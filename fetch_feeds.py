#!/usr/bin/env python3
"""
Low-Noise Personal RSS Reader — Feed Fetcher & OPML Generator.

Reads `feeds.json`, fetches all configured RSS/Atom feeds resiliently,
cleans/sanitizes HTML content already provided by the feeds (without scraping
external pages), writes `public/data.json`, and exports `feeds.opml`.
"""

from __future__ import annotations

import calendar
import concurrent.futures
import hashlib
import html
import json
import math
import re
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse
from xml.dom import minidom

_VENDOR_DIR = Path(__file__).resolve().parent / ".vendor"
if _VENDOR_DIR.is_dir() and str(_VENDOR_DIR) not in sys.path:
    sys.path.insert(0, str(_VENDOR_DIR))

import feedparser
import requests
from bs4 import BeautifulSoup, Comment, Tag

BASE_DIR = Path(__file__).resolve().parent
FEEDS_CONFIG_PATH = BASE_DIR / "feeds.json"
OUTPUT_DATA_PATH = BASE_DIR / "public" / "data.json"
OUTPUT_OPML_PATH = BASE_DIR / "feeds.opml"

REQUEST_TIMEOUT_SECONDS = 15
DEFAULT_MAX_ITEMS = 10
HIGH_VOLUME_MAX_ITEMS = 15
MAX_EXCERPT_CHARS = 280
WORDS_PER_MINUTE = 200
MAX_WORKERS = 6

USER_AGENT = "LowNoiseRSS/1.0 (+https://localhost/low-noise-rss; personal feed reader)"
REQUEST_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5",
    "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
}

STRIP_TAGS = {
    "script",
    "style",
    "iframe",
    "object",
    "embed",
    "form",
    "input",
    "button",
    "textarea",
    "select",
    "noscript",
    "svg",
    "canvas",
    "meta",
    "link",
    "audio",
    "video",
    "source",
}

ALLOWED_TAGS = {
    "p",
    "br",
    "a",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "blockquote",
    "ul",
    "ol",
    "li",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "pre",
    "code",
    "hr",
    "figure",
    "figcaption",
    "img",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "sup",
    "sub",
    "span",
    "div",
}

ALLOWED_ATTRS: dict[str, set[str]] = {
    "a": {"href", "title"},
    "img": {"src", "alt", "title"},
    "td": {"colspan", "rowspan"},
    "th": {"colspan", "rowspan"},
}

TRACKER_URL_PATTERNS = (
    "pixel.wp.com",
    "stats.wp.com",
    "feeds.feedburner.com",
    "doubleclick.net",
    "scorecardresearch.com",
    "quantserve.com",
    "pheedo.com",
    "1x1",
)


def is_safe_url(url: str, allow_mailto: bool = False) -> bool:
    """Return True if URL uses an allowed scheme."""
    if not url:
        return False
    parsed = urlparse(url.strip())
    allowed = {"http", "https"}
    if allow_mailto:
        allowed.add("mailto")
    return parsed.scheme.lower() in allowed


def is_tracking_image(src: str, width: str | None = None, height: str | None = None) -> bool:
    """Detect common 1x1 tracking pixels."""
    lower_src = src.lower()
    if any(pattern in lower_src for pattern in TRACKER_URL_PATTERNS):
        return True
    for dim in (width, height):
        if dim is not None:
            cleaned = re.sub(r"[^0-9]", "", str(dim))
            if cleaned in {"0", "1"}:
                return True
    return False


def clean_plain_text(raw_html: str) -> str:
    """Strip HTML tags and normalize whitespace into clean plain text."""
    if not raw_html:
        return ""
    if "<" not in raw_html:
        text = html.unescape(raw_html)
        return re.sub(r"\s+", " ", text).strip()
    soup = BeautifulSoup(raw_html, "html.parser")
    for tag in soup.find_all(STRIP_TAGS):
        tag.decompose()
    text = soup.get_text(separator=" ")
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def make_excerpt(plain_text: str, max_chars: int = MAX_EXCERPT_CHARS) -> str:
    """Truncate plain text cleanly at a word boundary."""
    if not plain_text:
        return ""
    if len(plain_text) <= max_chars:
        return plain_text
    truncated = plain_text[:max_chars].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return f"{truncated}…"


def estimate_reading_time(plain_text: str) -> int | None:
    """Estimate reading time in minutes at ~200 words per minute."""
    words = re.findall(r"\b\w+\b", plain_text)
    if not words:
        return None
    return max(1, math.ceil(len(words) / WORDS_PER_MINUTE))


def sanitize_html(raw_html: str) -> str | None:
    """Sanitize HTML already provided by the feed without fetching external resources."""
    if not raw_html or not raw_html.strip():
        return None

    soup = BeautifulSoup(raw_html, "html.parser")

    for comment in soup.find_all(string=lambda text: isinstance(text, Comment)):
        comment.extract()

    for tag in soup.find_all(STRIP_TAGS):
        tag.decompose()

    for tag in list(soup.find_all(True)):
        if not isinstance(tag, Tag):
            continue
        name = tag.name.lower()

        if name not in ALLOWED_TAGS:
            tag.unwrap()
            continue

        if name == "img":
            src = (tag.get("src") or "").strip()
            if not is_safe_url(src) or is_tracking_image(
                src, tag.get("width"), tag.get("height")
            ):
                tag.decompose()
                continue

        allowed_attrs = ALLOWED_ATTRS.get(name, set())
        new_attrs: dict[str, Any] = {}
        for attr, value in list(tag.attrs.items()):
            attr_lower = attr.lower()
            if attr_lower not in allowed_attrs:
                continue
            val_str = " ".join(value) if isinstance(value, list) else str(value)
            val_str = val_str.strip()
            if attr_lower == "href" and not is_safe_url(val_str, allow_mailto=True):
                continue
            if attr_lower == "src" and not is_safe_url(val_str):
                continue
            new_attrs[attr_lower] = val_str

        if name == "a" and "href" in new_attrs:
            new_attrs["rel"] = "noopener noreferrer"
            new_attrs["target"] = "_blank"

        tag.attrs = new_attrs

    # Remove empty paragraphs/divs that contain no text and no images
    for tag in list(soup.find_all(["p", "div", "span"])):
        if not tag.find("img") and not tag.get_text(strip=True):
            tag.decompose()

    sanitized = str(soup).strip()
    if not sanitized:
        return None

    # Verify there is meaningful content left
    visible_text = soup.get_text(strip=True)
    if not visible_text and not soup.find("img"):
        return None

    return sanitized


def extract_iso_date(entry: Any) -> str | None:
    """Extract publication date as an ISO 8601 UTC string."""
    for field in ("published_parsed", "updated_parsed", "created_parsed"):
        parsed_time = entry.get(field)
        if parsed_time:
            try:
                timestamp = calendar.timegm(parsed_time)
                dt = datetime.fromtimestamp(timestamp, tz=timezone.utc)
                return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
            except (TypeError, ValueError, OverflowError):
                continue
    return None


def extract_raw_html_from_entry(entry: Any) -> tuple[str, bool]:
    """
    Extract the richest HTML content already included in the feed entry.

    Returns (raw_html, has_full_content_field) where has_full_content_field
    indicates whether the feed explicitly provided `content` (e.g. content:encoded
    or atom:content) or substantial HTML body.
    """
    contents = entry.get("content") or []
    best_content = ""
    for block in contents:
        val = (block.get("value") or "").strip()
        if len(val) > len(best_content):
            best_content = val

    summary = (entry.get("summary") or entry.get("description") or "").strip()

    if best_content and len(best_content) >= len(summary):
        return best_content, True

    if summary:
        # Check if summary actually contains HTML markup
        looks_like_html = bool(re.search(r"<[a-zA-Z][^>]*>", summary))
        return summary, looks_like_html

    return "", False


def extract_image(entry: Any, raw_html: str) -> str | None:
    """Extract the best image URL already available in the feed entry."""
    # 1. media:content
    for media in entry.get("media_content") or []:
        url = (media.get("url") or "").strip()
        medium = (media.get("medium") or "").lower()
        mime = (media.get("type") or "").lower()
        if is_safe_url(url) and not is_tracking_image(url):
            if medium == "image" or mime.startswith("image/") or re.search(
                r"\.(jpe?g|png|webp|gif)(\?|$)", url, re.IGNORECASE
            ):
                return url

    # 2. media:thumbnail
    for thumb in entry.get("media_thumbnail") or []:
        url = (thumb.get("url") or "").strip()
        if is_safe_url(url) and not is_tracking_image(url):
            return url

    # 3. enclosures (image/*)
    for enc in entry.get("enclosures") or []:
        url = (enc.get("href") or enc.get("url") or "").strip()
        mime = (enc.get("type") or "").lower()
        if mime.startswith("image/") and is_safe_url(url) and not is_tracking_image(url):
            return url

    # 4. iTunes / podcast episode image
    entry_image = entry.get("image")
    if isinstance(entry_image, dict):
        url = (entry_image.get("href") or entry_image.get("url") or "").strip()
        if is_safe_url(url) and not is_tracking_image(url):
            return url

    # 5. First non-tracking <img> inside feed HTML
    if raw_html:
        soup = BeautifulSoup(raw_html, "html.parser")
        for img in soup.find_all("img"):
            src = (img.get("src") or "").strip()
            if is_safe_url(src) and not is_tracking_image(
                src, img.get("width"), img.get("height")
            ):
                return src

    # 6. YouTube native RSS fallback thumbnail from yt:videoId
    yt_video_id = (entry.get("yt_videoid") or "").strip()
    if yt_video_id:
        return f"https://i.ytimg.com/vi/{yt_video_id}/hqdefault.jpg"

    return None


def extract_audio_url(entry: Any) -> str | None:
    """Extract podcast audio enclosure URL if present."""
    for enc in entry.get("enclosures") or []:
        url = (enc.get("href") or enc.get("url") or "").strip()
        mime = (enc.get("type") or "").lower()
        if mime.startswith("audio/") and is_safe_url(url):
            return url
    return None


def make_item_id(source: str, entry: Any, link: str, title: str) -> str:
    """Build a stable short ID for a feed item."""
    raw_key = entry.get("id") or link or f"{source}::{title}"
    return hashlib.sha256(str(raw_key).encode("utf-8")).hexdigest()[:16]


def normalize_link(url: str) -> str:
    """Normalize a URL for reliable deduplication across overlapping feeds."""
    if not url:
        return ""
    parsed = urlparse(url.strip())
    scheme = parsed.scheme.lower()
    netloc = parsed.netloc.lower()
    path = parsed.path.rstrip("/") or "/"
    filtered_query = [
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=True)
        if not k.lower().startswith("utm_") and k.lower() not in {"fbclid", "gclid"}
    ]
    query = urlencode(filtered_query)
    return urlunparse((scheme, netloc, path, "", query, ""))


def deduplicate_and_cap_items(
    items: list[dict[str, Any]],
    category_limits: dict[str, int],
) -> tuple[list[dict[str, Any]], int, dict[str, int]]:
    """
    Sort items newest-first, deduplicate by normalized link, and apply any
    per-category maximum item cap (e.g. maxCategoryItems for 'Oggi - News').
    """
    sorted_items = sorted(items, key=lambda x: x["published"] or "", reverse=True)

    deduped: list[dict[str, Any]] = []
    seen_links: dict[str, dict[str, Any]] = {}
    duplicates_removed = 0

    for item in sorted_items:
        norm_link = normalize_link(item.get("link") or "")
        if norm_link and norm_link in seen_links:
            duplicates_removed += 1
            existing = seen_links[norm_link]
            # Keep track of additional overlapping sections/sources if different
            if item["source"] != existing["source"]:
                extra = existing.setdefault("alsoIn", [])
                if item["source"] not in extra:
                    extra.append(item["source"])
            continue
        if norm_link:
            seen_links[norm_link] = item
        deduped.append(item)

    capped: list[dict[str, Any]] = []
    category_counts: dict[str, int] = {}
    capped_removed: dict[str, int] = {}

    for item in deduped:
        cat_id = item["categoryId"]
        limit = category_limits.get(cat_id)
        current = category_counts.get(cat_id, 0)
        if limit is not None and current >= limit:
            capped_removed[cat_id] = capped_removed.get(cat_id, 0) + 1
            continue
        category_counts[cat_id] = current + 1
        capped.append(item)

    return capped, duplicates_removed, capped_removed


def fetch_single_feed(category: dict[str, Any], feed_cfg: dict[str, Any]) -> dict[str, Any]:
    """Fetch and parse one feed, returning its items and diagnostic status."""
    name = feed_cfg["name"]
    requested_url = feed_cfg["url"]
    high_volume = bool(feed_cfg.get("highVolume", False))
    max_items = HIGH_VOLUME_MAX_ITEMS if high_volume else DEFAULT_MAX_ITEMS

    status: dict[str, Any] = {
        "name": name,
        "category": category["name"],
        "categoryId": category["id"],
        "requestedUrl": requested_url,
        "finalUrl": requested_url,
        "redirected": False,
        "redirectChain": [],
        "httpStatus": None,
        "ok": False,
        "bozo": False,
        "bozoException": None,
        "totalEntries": 0,
        "savedEntries": 0,
        "highVolume": high_volume,
        "error": None,
    }

    try:
        response = requests.get(
            requested_url,
            headers=REQUEST_HEADERS,
            timeout=REQUEST_TIMEOUT_SECONDS,
            allow_redirects=True,
        )
        status["httpStatus"] = response.status_code
        status["finalUrl"] = response.url

        if response.history:
            status["redirected"] = response.url != requested_url
            status["redirectChain"] = [
                {"status": r.status_code, "url": r.url} for r in response.history
            ]

        response.raise_for_status()
    except requests.RequestException as exc:
        status["error"] = f"{type(exc).__name__}: {exc}"
        return {"status": status, "items": []}

    parsed = feedparser.parse(response.content)
    status["bozo"] = bool(parsed.get("bozo", False))
    if status["bozo"] and parsed.get("bozo_exception"):
        status["bozoException"] = str(parsed["bozo_exception"])

    entries = parsed.get("entries") or []
    status["totalEntries"] = len(entries)

    if not entries and status["bozo"]:
        status["error"] = f"Parse error: {status['bozoException']}"
        return {"status": status, "items": []}

    items: list[dict[str, Any]] = []
    for entry in entries:
        title = clean_plain_text(entry.get("title") or "") or "(Senza titolo)"
        link = (entry.get("link") or "").strip()
        published = extract_iso_date(entry)

        raw_html, has_html_content = extract_raw_html_from_entry(entry)
        plain_text = clean_plain_text(raw_html)
        excerpt = make_excerpt(plain_text)
        reading_time = estimate_reading_time(plain_text)
        content_html = sanitize_html(raw_html) if has_html_content else None
        image = extract_image(entry, raw_html)
        audio_url = extract_audio_url(entry)
        duration = (entry.get("itunes_duration") or "").strip() or None

        item: dict[str, Any] = {
            "id": make_item_id(name, entry, link, title),
            "title": title,
            "link": link,
            "source": name,
            "category": category["name"],
            "categoryId": category["id"],
            "highVolume": high_volume,
            "published": published,
            "image": image,
            "readingTimeMinutes": reading_time,
            "excerpt": excerpt,
            "contentHtml": content_html,
        }
        if audio_url:
            item["audioUrl"] = audio_url
        if duration:
            item["duration"] = duration

        items.append(item)

    # Keep the latest entries per feed (most recent first)
    items.sort(key=lambda x: x["published"] or "", reverse=True)
    items = items[:max_items]

    status["savedEntries"] = len(items)
    status["ok"] = True
    return {"status": status, "items": items}


def generate_opml(config: dict[str, Any], output_path: Path) -> None:
    """Export configured feeds as a standard OPML 2.0 XML file."""
    opml = ET.Element("opml", version="2.0")
    head = ET.SubElement(opml, "head")
    ET.SubElement(head, "title").text = "Low-Noise Personal RSS Feeds"
    ET.SubElement(head, "dateCreated").text = datetime.now(timezone.utc).strftime(
        "%a, %d %b %Y %H:%M:%S GMT"
    )

    body = ET.SubElement(opml, "body")
    for category in config.get("categories", []):
        cat_outline = ET.SubElement(
            body,
            "outline",
            text=category["name"],
            title=category["name"],
        )
        for feed in category.get("feeds", []):
            attrs = {
                "type": "rss",
                "text": feed["name"],
                "title": feed["name"],
                "xmlUrl": feed["url"],
            }
            if feed.get("siteUrl"):
                attrs["htmlUrl"] = feed["siteUrl"]
            ET.SubElement(cat_outline, "outline", **attrs)

    raw_xml = ET.tostring(opml, encoding="utf-8")
    pretty_xml = minidom.parseString(raw_xml).toprettyxml(
        indent="  ", encoding="utf-8"
    )
    output_path.write_bytes(pretty_xml)


def print_summary(feed_statuses: list[dict[str, Any]]) -> None:
    """Print a concise status table to stdout."""
    print("\n=== RIEPILOGO VERIFICA FEED ===\n")
    header = f"{'Categoria':<18} | {'Fonte':<34} | {'HTTP':<4} | {'Elem':<7} | {'Note'}"
    print(header)
    print("-" * len(header))

    ok_count = 0
    redirect_count = 0
    fail_count = 0

    for st in feed_statuses:
        http_str = str(st["httpStatus"]) if st["httpStatus"] is not None else "ERR"
        elem_str = f"{st['savedEntries']}/{st['totalEntries']}"
        notes: list[str] = []

        if st["ok"]:
            ok_count += 1
        else:
            fail_count += 1
            notes.append(f"ERRORE: {st['error']}")

        if st["redirected"]:
            redirect_count += 1
            notes.append(f"REDIRECT -> {st['finalUrl']}")

        if st["bozo"] and st["ok"]:
            notes.append(f"bozo: {st['bozoException']}")

        note_str = " ; ".join(notes) if notes else "OK"
        print(
            f"{st['category']:<18} | {st['name']:<34} | {http_str:<4} | {elem_str:<7} | {note_str}"
        )

    print(
        f"\nTotale: {len(feed_statuses)} feed | OK: {ok_count} | Falliti: {fail_count} | Reindirizzati: {redirect_count}\n"
    )


def main() -> int:
    if not FEEDS_CONFIG_PATH.exists():
        print(f"Errore: file di configurazione non trovato: {FEEDS_CONFIG_PATH}", file=sys.stderr)
        return 1

    with FEEDS_CONFIG_PATH.open("r", encoding="utf-8") as fh:
        config = json.load(fh)

    tasks: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for category in config.get("categories", []):
        for feed in category.get("feeds", []):
            tasks.append((category, feed))

    results: list[dict[str, Any]] = [None] * len(tasks)  # type: ignore[list-item]
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        future_to_idx = {
            executor.submit(fetch_single_feed, cat, feed): idx
            for idx, (cat, feed) in enumerate(tasks)
        }
        for future in concurrent.futures.as_completed(future_to_idx):
            idx = future_to_idx[future]
            results[idx] = future.result()

    feed_statuses = [r["status"] for r in results]
    raw_items = [item for r in results for item in r["items"]]
    category_limits = {
        c["id"]: int(c["maxCategoryItems"])
        for c in config.get("categories", [])
        if c.get("maxCategoryItems") is not None
    }
    all_items, duplicates_removed, capped_removed = deduplicate_and_cap_items(
        raw_items, category_limits
    )

    OUTPUT_DATA_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "limits": {
            "default": DEFAULT_MAX_ITEMS,
            "highVolume": HIGH_VOLUME_MAX_ITEMS,
        },
        "deduplication": {
            "duplicatesRemoved": duplicates_removed,
            "categoryCapRemoved": capped_removed,
        },
        "categories": [
            {
                "id": c["id"],
                "name": c["name"],
                "description": c.get("description", ""),
                "priority": c.get("priority", "medium"),
                "feedCount": len(c.get("feeds", [])),
                **(
                    {"maxCategoryItems": int(c["maxCategoryItems"])}
                    if c.get("maxCategoryItems") is not None
                    else {}
                ),
            }
            for c in config.get("categories", [])
        ],
        "feeds": feed_statuses,
        "items": all_items,
    }

    with OUTPUT_DATA_PATH.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)

    generate_opml(config, OUTPUT_OPML_PATH)
    print_summary(feed_statuses)
    print(
        f"Deduplicazione: {duplicates_removed} duplicati rimossi | "
        f"Cap per categoria: {capped_removed or 'nessuno'}"
    )
    print(f"Salvato: {OUTPUT_DATA_PATH} ({len(all_items)} articoli totali)")
    print(f"Esportato: {OUTPUT_OPML_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
