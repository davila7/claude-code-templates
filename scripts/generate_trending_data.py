#!/usr/bin/env python3
"""
Trending Data Generator Script
Fetches download data from Supabase and generates trending-data.json for the Claude Code Templates project.
"""

import json
import os
import requests
import time
from datetime import datetime, timedelta, timezone
from collections import defaultdict, Counter
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

# Single source of truth for the plural bucket name of every component type the
# CLI can track. Keys are what `component_downloads.component_type` holds; the
# fallback for anything missing here is a naive plural, so a new CLI type still
# shows up in trending instead of disappearing.
TYPE_PLURALS = {
    'command': 'commands',
    'agent': 'agents',
    'setting': 'settings',
    'hook': 'hooks',
    'mcp': 'mcps',
    'skill': 'skills',
    'template': 'templates',
    'mod': 'mods',
    'loop': 'loops',
    'plugin': 'plugins',
    'workflow': 'workflows',
    'sandbox': 'sandbox',
}

# Buckets that always exist in the output, with fallback data when Supabase has
# no rows for them.
FALLBACK_TYPES = ['commands', 'agents', 'settings', 'hooks', 'mcps', 'skills', 'templates']


TYPE_SINGULARS = {plural: singular for singular, plural in TYPE_PLURALS.items()}

# Types renamed in the CLI. Older CLI versions keep writing the old name, so the
# rows have to be folded into the current type or the component's downloads are
# split across two buckets. `function-hook` became `mod` in #910 (2026-09-16).
TYPE_ALIASES = {
    'function-hook': 'mod',
    'function-hooks': 'mod',
}


# The columns process_downloads_data reads. The anon role may SELECT only these
# (ip_address and user_agent are PII and not granted), so `select=*` is denied.
DOWNLOAD_COLUMNS = ("id,component_type,component_name,category,country,download_timestamp,"
                    "client_agent,client_entrypoint,client_is_tty")


def canonical_type(component_type):
    """Collapse the spellings of a component_type to one key.

    Downloads are aggregated per component under this key, so a component with
    both `mod` and `function-hook` (or `mods`) rows counts once, with its
    downloads summed, instead of appearing as two half-counted components.
    """
    if component_type in TYPE_ALIASES:
        return TYPE_ALIASES[component_type]
    if component_type in TYPE_PLURALS:
        return component_type
    return TYPE_SINGULARS.get(component_type, component_type)


def plural_type(component_type):
    """Map a raw component_type from Supabase to its trending bucket name."""
    canonical = canonical_type(component_type)
    if canonical in TYPE_PLURALS:
        return TYPE_PLURALS[canonical]
    return canonical if canonical.endswith('s') else canonical + 's'

# Unique installers come from a daily summary row that pg_cron writes in
# Supabase (database/migrations/007_supabase_trending_installer_summary.sql):
# the anon key cannot read ip_address, and the all-time count is too slow for
# an anon request. Without the row (migration not applied, cron failed) the
# page falls back to raw downloads.
SUMMARY_MAX_AGE = timedelta(days=7)
# "Rising this week" needs this many installers in the last 7 days, so 3 -> 9
# does not beat 300 -> 400.
RISING_MIN_INSTALLERS = 25
RISING_LIMIT = 8


def fetch_installer_summary(supabase_url, headers):
    """Return the summary's `data` dict, or None when it is missing or stale."""
    url = (f"{supabase_url}/rest/v1/trending_installer_summary"
           f"?select=computed_at,data&id=eq.1")
    try:
        response = requests.get(url, headers=headers, timeout=30)
    except requests.RequestException as e:
        print(f"::warning::Installer summary unavailable ({e}); /trending shows downloads only")
        return None
    if response.status_code != 200:
        print(f"::warning::Installer summary unavailable (HTTP {response.status_code}); "
              "apply migration 007 to show unique installers")
        return None
    rows = response.json()
    if not rows:
        print("::warning::Installer summary is empty; /trending shows downloads only")
        return None
    computed_at = datetime.fromisoformat(rows[0]['computed_at'].replace('Z', '+00:00'))
    if datetime.now(timezone.utc) - computed_at > SUMMARY_MAX_AGE:
        print(f"::warning::Installer summary is stale (computed {computed_at.isoformat()}); not used")
        return None
    data = rows[0]['data']
    data['computedAt'] = computed_at.isoformat()
    return data


def strip_ext(value):
    for ext in ('.md', '.json'):
        if value.endswith(ext):
            return value[:-len(ext)]
    return value


def load_catalog(path='docs/components.json'):
    """(singular type, name) -> [{'path', 'category'}] for every catalog component.

    Download rows carry whatever the CLI sent, so names are only linked,
    shared or listed as rising when they match a real catalog entry.
    """
    try:
        with open(path, encoding='utf-8') as f:
            catalog = json.load(f)
    except (OSError, ValueError) as e:
        print(f"::warning::Catalog not readable ({e}); trending entries get no links")
        return {}
    index = defaultdict(list)
    for plural, items in catalog.items():
        if not isinstance(items, list):
            continue
        singular = canonical_type(plural)
        for c in items:
            if not isinstance(c, dict) or not c.get('name') or not c.get('path'):
                continue
            index[(singular, strip_ext(c['name']))].append({
                'path': strip_ext(c['path']).strip('/'),
                'category': c.get('category') or '',
            })
    return index


def catalog_match(catalog, component_type, name, category):
    matches = catalog.get((component_type, name)) or []
    for m in matches:
        if m['category'] == category:
            return m
    return matches[0] if len(matches) == 1 else None


def count_added_this_month(content_dir='dashboard/public/component-content', now=None):
    """Components whose first commit (meta.addedAt) is in the current UTC month."""
    now = now or datetime.now(timezone.utc)
    month = now.strftime('%Y-%m')
    if not os.path.isdir(content_dir):
        return None
    count = 0
    for root, _, files in os.walk(content_dir):
        if os.path.relpath(root, content_dir).split(os.sep)[0] == 'templates':
            continue
        for file in files:
            if not file.endswith('.json'):
                continue
            try:
                with open(os.path.join(root, file), encoding='utf-8') as f:
                    added = (json.load(f).get('meta') or {}).get('addedAt')
            except (OSError, ValueError):
                continue
            if not added:
                continue
            try:
                added_utc = datetime.fromisoformat(added).astimezone(timezone.utc)
            except ValueError:
                continue
            if added_utc.strftime('%Y-%m') == month:
                count += 1
    return count


def row_key(component_type, component_name):
    """Aggregation key and display name of a raw download/summary row."""
    canonical = canonical_type(component_type)
    actual_name = component_name.split('/')[-1]
    category = component_name.split('/')[0] if '/' in component_name else None
    return f"{canonical}-{actual_name}", canonical, actual_name, category


def installer_index(summary):
    """component key -> (installers last 7 days, installers the 7 days before)."""
    index = {}
    for row in (summary or {}).get('components') or []:
        try:
            key = row_key(row["type"], row["name"])[0]
            cur, prev = int(row['current']), int(row['previous'])
        except (KeyError, TypeError, ValueError):
            continue
        # One component can arrive under two raw names; distinct installers
        # cannot be added up, so keep the larger window.
        old = index.get(key, (0, 0))
        index[key] = (max(old[0], cur), max(old[1], prev))
    return index


def build_installers_block(summary, added_this_month):
    if not summary:
        return None
    window = summary.get('window') or {}
    monthly = [
        {'month': m['month'], 'new': int(m['new']), 'cumulative': int(m['cumulative'])}
        for m in summary.get('monthly') or []
    ]
    return {
        'asOf': summary.get('asOf'),
        'computedAt': summary.get('computedAt'),
        'total': int(summary.get('totalInstallers') or 0),
        'monthly': monthly,
        'activeWeek': int(window.get('current') or 0),
        'activePrevWeek': int(window.get('previous') or 0),
        'returningWeek': int(window.get('returning') or 0),
        'addedThisMonth': added_this_month,
    }


def fetch_with_retry(url, headers, max_retries=5, timeout=60):
    """
    Fetch data from API with retry logic and exponential backoff.
    Handles 500, 503, timeouts, and connection errors with aggressive retries.

    Args:
        url: The URL to fetch
        headers: Request headers
        max_retries: Maximum number of retry attempts
        timeout: Request timeout in seconds

    Returns:
        Response object or None if all retries failed
    """
    retryable_statuses = {500, 502, 503, 504}

    for attempt in range(max_retries):
        try:
            response = requests.get(url, headers=headers, timeout=timeout)

            # Return successful responses
            if response.status_code in [200, 206]:
                return response

            # Retry on server errors with exponential backoff
            if response.status_code in retryable_statuses:
                if attempt < max_retries - 1:
                    wait_time = (2 ** attempt) * 3  # 3s, 6s, 12s, 24s
                    print(f"⏳ Server error {response.status_code} on attempt {attempt + 1}/{max_retries}. Retrying in {wait_time}s...")
                    time.sleep(wait_time)
                    continue
                else:
                    print(f"⚠️  Server error {response.status_code} after {max_retries} attempts")
                    return None

            # For non-retryable errors, return immediately
            print(f"⚠️  API returned status {response.status_code}: {response.text[:200]}")
            return None

        except requests.exceptions.Timeout:
            if attempt < max_retries - 1:
                wait_time = (2 ** attempt) * 3
                print(f"⏳ Request timeout on attempt {attempt + 1}/{max_retries}. Retrying in {wait_time}s...")
                time.sleep(wait_time)
                continue
            else:
                print(f"❌ Request timed out after {max_retries} attempts")
                return None

        except requests.exceptions.ConnectionError:
            if attempt < max_retries - 1:
                wait_time = (2 ** attempt) * 3
                print(f"⏳ Connection error on attempt {attempt + 1}/{max_retries}. Retrying in {wait_time}s...")
                time.sleep(wait_time)
                continue
            else:
                print(f"❌ Connection failed after {max_retries} attempts")
                return None

        except requests.exceptions.RequestException as e:
            print(f"❌ Request error: {str(e)}")
            return None

    return None

def main():
    """Main function to generate trending data"""
    print("🚀 Generating trending data from Supabase...")
    
    # Get Supabase credentials
    supabase_url = os.getenv("SUPABASE_URL")
    supabase_api_key = os.getenv("SUPABASE_API_KEY")
    
    if not supabase_url or not supabase_api_key:
        print("❌ Error: Missing Supabase credentials in .env file")
        return
    
    try:
        # Fetch all component downloads using REST API
        print("📊 Fetching download data from Supabase...")
        
        headers = {
            'apikey': supabase_api_key,
            'Authorization': f'Bearer {supabase_api_key}',
            'Content-Type': 'application/json'
        }
        
        # Get total count first
        count_url = f"{supabase_url}/rest/v1/component_downloads?select=id"
        count_headers = {**headers, 'Prefer': 'count=exact'}
        count_response = requests.head(count_url, headers=count_headers)
        
        total_count = 0
        if 'content-range' in count_response.headers:
            total_count = int(count_response.headers['content-range'].split('/')[-1])
        
        print(f"📊 Total records in database: {total_count}")
        
        # Fetch ALL data using cursor-based pagination
        all_downloads = []
        page_size = 1000
        last_id = 0
        page_num = 0
        consecutive_errors = 0
        max_consecutive_errors = 3

        print("📊 Using cursor-based pagination to fetch all records...")

        while True:
            page_num += 1

            api_url = (f"{supabase_url}/rest/v1/component_downloads?select={DOWNLOAD_COLUMNS}"
                       f"&id=gt.{last_id}&order=id.asc&limit={page_size}")

            response = fetch_with_retry(api_url, headers, max_retries=5, timeout=60)

            if response is None:
                consecutive_errors += 1
                if consecutive_errors >= max_consecutive_errors:
                    # A partial table would publish wrong totals and trends;
                    # yesterday's file is the better answer.
                    keep_previous_trending_data(
                        f"{max_consecutive_errors} consecutive page failures after id {last_id} "
                        f"({len(all_downloads):,} of {total_count:,} records)")
                    return
                # Retry the same page; skipping ids would silently drop rows.
                print(f"⚠️  Retrying page after id {last_id} (attempt {consecutive_errors}/{max_consecutive_errors})")
                time.sleep(5)
                continue

            page_data = response.json()
            if not page_data:
                print(f"✅ Reached end of data at page {page_num}")
                break

            consecutive_errors = 0  # Reset on success
            all_downloads.extend(page_data)
            last_id = page_data[-1]['id']

            # Progress indicator every 50 pages
            if page_num % 50 == 0:
                pct = (len(all_downloads) / total_count * 100) if total_count > 0 else 0
                print(f"📄 Page {page_num}: {len(all_downloads):,}/{total_count:,} records ({pct:.1f}%)")

            if len(page_data) < page_size:
                print(f"✅ Fetched final page {page_num} with {len(page_data)} records")
                break

            if len(all_downloads) >= 10000000:
                print(f"⚠️  Reached safety limit of 10,000,000 records")
                break
        
        if not all_downloads:
            keep_previous_trending_data("no rows fetched from Supabase")
            return

        print(f"\n✅ Successfully fetched {len(all_downloads):,} total records from Supabase")
        print(f"📊 Processing download data to generate trending statistics...")
        installer_summary = fetch_installer_summary(supabase_url, headers)
        trending_data = process_downloads_data(
            all_downloads,
            installer_summary=installer_summary,
            catalog=load_catalog(),
            added_this_month=count_added_this_month(),
        )
        
        # Write to JSON file
        output_file = "docs/trending-data.json"
        with open(output_file, 'w', encoding='utf-8') as f:
            json.dump(trending_data, f, indent=2, ensure_ascii=False)
        
        print(f"✅ Successfully generated {output_file}")
        print(f"📊 Statistics:")
        for component_type, items in trending_data['trending'].items():
            print(f"   • {component_type}: {len(items)} items")
        
    except Exception as e:
        keep_previous_trending_data(f"error: {e}")

def keep_previous_trending_data(reason):
    """
    Leave docs/trending-data.json as it is. The daily cron used to overwrite
    it with hardcoded placeholder data (or with a partial table) whenever
    Supabase failed, and then publish that to aitmpl.com.
    """
    print(f"::warning::Trending data not refreshed ({reason}); keeping the previous docs/trending-data.json")

def client_kind(download):
    """
    Who ran the CLI for one download row, from the columns of migration 004
    (filled by CLI >= 1.32.0, cli-tool/src/agent-detection.js). Self-reported.
    Returns 'agent', 'human', 'nonInteractive', or 'unknown' (older CLI).
    """
    is_tty = download.get('client_is_tty')
    if is_tty is None:
        return 'unknown'
    if download.get('client_agent'):
        return 'agent'
    return 'human' if is_tty else 'nonInteractive'


def build_client_split(rows, chart_dates):
    """
    Agent vs human split for the last 30 days. rows: (date 'YYYY-MM-DD', download).
    Rows from CLIs that do not report (client_is_tty null) count only as 'unknown'.
    """
    kinds = ('agent', 'human', 'nonInteractive', 'unknown')
    daily = {kind: defaultdict(int) for kind in kinds}
    agents = Counter()
    entrypoints = Counter()
    first_reported = None
    window = set(chart_dates)
    for date, download in rows:
        if date not in window:
            continue
        kind = client_kind(download)
        daily[kind][date] += 1
        if kind == 'unknown':
            continue
        if first_reported is None or date < first_reported:
            first_reported = date
        if kind == 'agent':
            agents[download['client_agent']] += 1
            if download.get('client_entrypoint'):
                entrypoints[download['client_entrypoint']] += 1
    totals = {kind: sum(daily[kind].values()) for kind in kinds}
    return {
        'since': first_reported,
        'totals': totals,
        'agents': [{'name': name, 'downloads': n} for name, n in agents.most_common(10)],
        'entrypoints': [{'name': name, 'downloads': n} for name, n in entrypoints.most_common(8)],
        'daily': {
            'dates': chart_dates,
            **{kind: [daily[kind].get(d, 0) for d in chart_dates] for kind in kinds},
        },
    }


def process_downloads_data(downloads, installer_summary=None, catalog=None, added_this_month=None):
    """Process raw download data and generate trending structure.

    With an installer summary every list is ranked by unique installers in the
    last 7 days (raw downloads break ties), and `installers` + `rising` are
    added. Without it the lists stay ranked by weekly downloads.
    """
    catalog = catalog or {}
    installers = installer_index(installer_summary)

    # Components to exclude from trending (test/internal components)
    EXCLUDED_COMPONENTS = {
        'test-command', 'test-agent', 'test-setting', 'test-hook',
        'test-mcp', 'test-skill', 'test-template', 'test-from-production',
        'test-component', 'test', 'demo-component', 'example-component'
    }

    # Calculate date ranges with timezone awareness
    now = datetime.now(timezone.utc)
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_start = today_start - timedelta(days=7)
    month_start = today_start - timedelta(days=30)

    # For charting - collect daily data for the last 30 days
    chart_data = defaultdict(lambda: defaultdict(int))  # {date: {category: count}}
    
    # Group downloads by component
    component_stats = defaultdict(lambda: {
        'total': 0,
        'today': 0,
        'week': 0,
        'month': 0,
        'component_type': '',
        'category': '',
        'name': ''
    })

    # (date, row) for the last 30 days, for the agent vs human split
    client_rows = []

    # Track unique countries
    unique_countries = set()
    # Track downloads by country
    country_downloads = Counter()
    
    # Debug: Show sample of downloads and date ranges
    print(f"🔍 Processing {len(downloads)} downloads...")
    print(f"📄 Sample download record: {downloads[0] if downloads else 'None'}")
    print(f"📅 Date ranges being used:")
    print(f"   • now: {now}")
    print(f"   • today_start: {today_start}")
    print(f"   • week_start: {week_start}")
    print(f"   • month_start: {month_start}")

    # Debug: Track downloads by period
    today_count = 0
    week_count = 0
    month_count = 0

    for download in downloads:
        # Parse download timestamp with proper timezone handling
        timestamp_str = download['download_timestamp']
        if timestamp_str.endswith('Z'):
            timestamp_str = timestamp_str.replace('Z', '+00:00')
        elif '+' not in timestamp_str and '-' not in timestamp_str[-6:]:
            # No timezone info, assume UTC
            timestamp_str = timestamp_str + '+00:00'

        try:
            download_time = datetime.fromisoformat(timestamp_str)
            # Convert to UTC if not already
            if download_time.tzinfo is None:
                download_time = download_time.replace(tzinfo=timezone.utc)
        except:
            # Fallback to current time if parsing fails
            download_time = datetime.now(timezone.utc)

        # Create key that matches generate_components_json.py structure
        # The key should match format: component_type/category/name
        category = download.get('category', 'general')
        component_name = download['component_name']
        # Normalize before aggregating so mixed spellings of the same type don't
        # split one component into two rows with half the downloads each.
        component_type = canonical_type(download['component_type'])

        # Handle case where component_name already includes category (like "frontend/react-expert")
        if '/' in component_name:
            category = component_name.split('/')[0]
            actual_name = component_name.split('/')[-1]
        else:
            actual_name = component_name

        # Skip test/internal components
        if actual_name.lower() in EXCLUDED_COMPONENTS:
            continue

        component_key = f"{component_type}-{actual_name}"
        stats = component_stats[component_key]

        # Set component info
        stats['name'] = actual_name
        stats['component_type'] = component_type
        stats['category'] = category

        # Count downloads by time period
        stats['total'] += 1

        # Track unique countries
        country = download.get('country', 'Unknown')
        if country and country != 'Unknown':
            unique_countries.add(country)
            country_downloads[country] += 1

        if download_time >= today_start:
            stats['today'] += 1
            today_count += 1

        if download_time >= week_start:
            stats['week'] += 1
            week_count += 1

        if download_time >= month_start:
            stats['month'] += 1
            month_count += 1

        # Collect daily data for chart (last 30 days only)
        if download_time >= month_start:
            download_date = download_time.strftime('%Y-%m-%d')

            chart_data[download_date][plural_type(component_type)] += 1
            client_rows.append((download_date, download))

    # Debug: Print total counts by period
    print(f"📊 Total downloads by period:")
    print(f"   • Today: {today_count}")
    print(f"   • Week: {week_count}")
    print(f"   • Month: {month_count}")
    print(f"   • Total processed: {len(downloads)}")

    # Debug: Show oldest and newest records
    if downloads:
        print(f"📅 Date range in data:")
        print(f"   • Newest: {downloads[0]['download_timestamp']}")
        print(f"   • Oldest: {downloads[-1]['download_timestamp']}")

    # Group by component type and create trending structure
    trending_by_type = defaultdict(list)
    
    for component_key, stats in component_stats.items():
        component_type = stats['component_type']
        
        trending_item = {
            'id': component_key.lower().replace(' ', '-'),
            'name': stats['name'],
            'category': stats['category'],
            'downloadsToday': stats['today'],
            'downloadsWeek': stats['week'],
            'downloadsMonth': stats['month'],
            'downloadsTotal': stats['total']
        }
        match = catalog_match(catalog, component_type, stats['name'], stats['category'])
        if match:
            trending_item['path'] = match['path']
        if installer_summary:
            cur, prev = installers.get(component_key, (0, 0))
            trending_item['installersWeek'] = cur
            trending_item['installersPrevWeek'] = prev
        
        trending_by_type[component_type].append(trending_item)
    
    # Sort each type by weekly downloads (most trending)
    for component_type in trending_by_type:
        trending_by_type[component_type].sort(key=rank_key, reverse=True)
        # The per-type top 10 is cut when the buckets are merged below.
    
    # Process chart data for cumulative growth
    chart_dates = []
    chart_categories = list(dict.fromkeys(
        FALLBACK_TYPES + sorted({plural_type(t) for t in trending_by_type})
    ))
    chart_series = {category: [] for category in chart_categories}

    # Generate the last 30 days
    for i in range(29, -1, -1):  # 29 days ago to today
        date = (today_start - timedelta(days=i)).strftime('%Y-%m-%d')
        chart_dates.append(date)

    # Calculate cumulative data for each category
    for category in chart_categories:
        cumulative = 0
        for date in chart_dates:
            daily_count = chart_data.get(date, {}).get(category, 0)
            cumulative += daily_count
            chart_series[category].append(cumulative)

    # Calculate global statistics from ALL components (before limiting to top 10)
    total_components = len(component_stats)
    total_all_downloads = sum(stats['total'] for stats in component_stats.values())
    total_month_downloads = sum(stats['month'] for stats in component_stats.values())
    total_week_downloads = sum(stats['week'] for stats in component_stats.values())
    total_today_downloads = sum(stats['today'] for stats in component_stats.values())

    print(f"📊 Global Statistics:")
    print(f"   • Total Components: {total_components}")
    print(f"   • Total Downloads: {total_all_downloads:,}")
    print(f"   • Monthly Downloads: {total_month_downloads:,}")
    print(f"   • Weekly Downloads: {total_week_downloads:,}")
    print(f"   • Today Downloads: {total_today_downloads:,}")
    print(f"   • Unique Countries: {len(unique_countries)}")

    # Get top 5 countries by downloads
    top_countries = country_downloads.most_common(5)

    # Country code to name and flag mapping
    country_info = {
        'US': {'name': 'United States', 'flag': '🇺🇸'},
        'GB': {'name': 'United Kingdom', 'flag': '🇬🇧'},
        'IN': {'name': 'India', 'flag': '🇮🇳'},
        'DE': {'name': 'Germany', 'flag': '🇩🇪'},
        'CA': {'name': 'Canada', 'flag': '🇨🇦'},
        'FR': {'name': 'France', 'flag': '🇫🇷'},
        'AU': {'name': 'Australia', 'flag': '🇦🇺'},
        'JP': {'name': 'Japan', 'flag': '🇯🇵'},
        'BR': {'name': 'Brazil', 'flag': '🇧🇷'},
        'ES': {'name': 'Spain', 'flag': '🇪🇸'},
        'IT': {'name': 'Italy', 'flag': '🇮🇹'},
        'NL': {'name': 'Netherlands', 'flag': '🇳🇱'},
        'SE': {'name': 'Sweden', 'flag': '🇸🇪'},
        'CH': {'name': 'Switzerland', 'flag': '🇨🇭'},
        'PL': {'name': 'Poland', 'flag': '🇵🇱'},
        'MX': {'name': 'Mexico', 'flag': '🇲🇽'},
        'CN': {'name': 'China', 'flag': '🇨🇳'},
        'KR': {'name': 'South Korea', 'flag': '🇰🇷'},
        'SG': {'name': 'Singapore', 'flag': '🇸🇬'},
        'IE': {'name': 'Ireland', 'flag': '🇮🇪'},
        'NO': {'name': 'Norway', 'flag': '🇳🇴'},
        'FI': {'name': 'Finland', 'flag': '🇫🇮'},
        'DK': {'name': 'Denmark', 'flag': '🇩🇰'},
        'BE': {'name': 'Belgium', 'flag': '🇧🇪'},
        'AT': {'name': 'Austria', 'flag': '🇦🇹'},
        'NZ': {'name': 'New Zealand', 'flag': '🇳🇿'},
        'PT': {'name': 'Portugal', 'flag': '🇵🇹'},
        'IL': {'name': 'Israel', 'flag': '🇮🇱'},
        'AR': {'name': 'Argentina', 'flag': '🇦🇷'},
        'CO': {'name': 'Colombia', 'flag': '🇨🇴'},
        'CL': {'name': 'Chile', 'flag': '🇨🇱'},
        'ZA': {'name': 'South Africa', 'flag': '🇿🇦'},
        'RU': {'name': 'Russia', 'flag': '🇷🇺'},
        'TR': {'name': 'Turkey', 'flag': '🇹🇷'},
        'TH': {'name': 'Thailand', 'flag': '🇹🇭'},
        'MY': {'name': 'Malaysia', 'flag': '🇲🇾'},
        'ID': {'name': 'Indonesia', 'flag': '🇮🇩'},
        'PH': {'name': 'Philippines', 'flag': '🇵🇭'},
        'VN': {'name': 'Vietnam', 'flag': '🇻🇳'},
        'PK': {'name': 'Pakistan', 'flag': '🇵🇰'},
        'BD': {'name': 'Bangladesh', 'flag': '🇧🇩'},
        'UA': {'name': 'Ukraine', 'flag': '🇺🇦'},
        'RO': {'name': 'Romania', 'flag': '🇷🇴'},
        'CZ': {'name': 'Czech Republic', 'flag': '🇨🇿'},
        'GR': {'name': 'Greece', 'flag': '🇬🇷'},
        'HU': {'name': 'Hungary', 'flag': '🇭🇺'}
    }

    # Format top countries data
    top_countries_data = []
    for country_code, downloads in top_countries:
        country_data = country_info.get(country_code, {'name': country_code, 'flag': '🌍'})
        percentage = (downloads / total_all_downloads * 100) if total_all_downloads > 0 else 0

        top_countries_data.append({
            'code': country_code,
            'name': country_data['name'],
            'flag': country_data['flag'],
            'downloads': downloads,
            'percentage': round(percentage, 1)
        })

    print(f"🌍 Top 5 Countries:")
    for country in top_countries_data:
        print(f"   • {country['flag']} {country['name']}: {country['downloads']:,} ({country['percentage']}%)")

    # Create final structure
    trending_data = {
        "lastUpdated": now.isoformat() + "Z",
        "globalStats": {
            "totalComponents": total_components,
            "totalDownloads": total_all_downloads,
            "monthlyDownloads": total_month_downloads,
            "weeklyDownloads": total_week_downloads,
            "todayDownloads": total_today_downloads,
            "totalCountries": len(unique_countries)
        },
        "topCountries": top_countries_data,
        "trending": {},
        "chartData": {
            "dates": chart_dates,
            "series": chart_series
        },
        "clientSplit": build_client_split(client_rows, chart_dates),
        "installers": build_installers_block(installer_summary, added_this_month),
    }
    
    # Debug: Print what component types we found
    print(f"🔍 Component types found in data: {list(trending_by_type.keys())}")

    # Populate trending data with every type present in the downloads. Types are
    # merged by their plural bucket so a singular and a plural component_type for
    # the same thing land in one list.
    merged = defaultdict(list)
    for db_type, items in trending_by_type.items():
        merged[plural_type(db_type)].extend(items)

    for json_type, items in merged.items():
        items.sort(key=rank_key, reverse=True)
        trending_data['trending'][json_type] = items[:10]
        print(f"✅ Using real data for {json_type}: {len(items[:10])} items")

    # Add fallback data only for the core types that have no real data at all
    for json_type in FALLBACK_TYPES:
        if json_type not in trending_data['trending']:
            trending_data['trending'][json_type] = create_fallback_data(json_type)
            print(f"⚠️  Using fallback data for {json_type}")
    
    # Add "all" category with top 10 across all categories
    all_items = []
    for items in trending_by_type.values():
        all_items.extend(items)
    
    # Sort all items by weekly downloads and take top 10
    all_items.sort(key=rank_key, reverse=True)
    trending_data['trending']['all'] = all_items[:10]

    trending_data['rising'] = build_rising(trending_by_type)

    return trending_data


def rank_key(item):
    """Unique installers this week when known, then raw weekly downloads."""
    return (item.get('installersWeek', 0), item['downloadsWeek'])


def build_rising(trending_by_type):
    """Catalog components with the largest gain in weekly installers."""
    rising = []
    for component_type, items in trending_by_type.items():
        for item in items:
            cur = item.get('installersWeek')
            prev = item.get('installersPrevWeek', 0)
            if cur is None or 'path' not in item:
                continue
            # Same rule as isRising() in dashboard/src/lib/trending-share.ts.
            if cur < RISING_MIN_INSTALLERS or (prev and cur < prev * 1.25):
                continue
            rising.append({
                'type': plural_type(component_type),
                'name': item['name'],
                'category': item['category'],
                'path': item['path'],
                'installersWeek': cur,
                'installersPrevWeek': prev,
                'downloadsTotal': item['downloadsTotal'],
            })
    rising.sort(key=lambda r: (r['installersWeek'] - r['installersPrevWeek'], r['installersWeek']), reverse=True)
    return rising[:RISING_LIMIT]


def create_fallback_data(component_type):
    """Create fallback data for component types with no real data"""
    
    fallback_data = {
        'commands': [
            {
                'id': 'react-component-generator',
                'name': 'React Component Generator',
                'category': 'frontend',
                'downloadsToday': 45,
                'downloadsWeek': 234,
                'downloadsMonth': 567,
                'downloadsTotal': 1248
            },
            {
                'id': 'api-endpoint-generator',
                'name': 'API Endpoint Generator', 
                'category': 'backend',
                'downloadsToday': 32,
                'downloadsWeek': 189,
                'downloadsMonth': 445,
                'downloadsTotal': 967
            }
        ],
        'agents': [
            {
                'id': 'react-expert',
                'name': 'React Performance Expert',
                'category': 'frontend',
                'downloadsToday': 28,
                'downloadsWeek': 156,
                'downloadsMonth': 389,
                'downloadsTotal': 834
            },
            {
                'id': 'security-analyst',
                'name': 'Security Code Analyst',
                'category': 'security', 
                'downloadsToday': 35,
                'downloadsWeek': 178,
                'downloadsMonth': 423,
                'downloadsTotal': 912
            }
        ],
        'settings': [
            {
                'id': 'vscode-theme',
                'name': 'Optimized VSCode Settings',
                'category': 'editor',
                'downloadsToday': 67,
                'downloadsWeek': 345,
                'downloadsMonth': 892,
                'downloadsTotal': 1876
            }
        ],
        'hooks': [
            {
                'id': 'pre-commit-tests',
                'name': 'Pre-commit Test Runner',
                'category': 'testing',
                'downloadsToday': 23,
                'downloadsWeek': 123,
                'downloadsMonth': 298,
                'downloadsTotal': 645
            }
        ],
        'mcps': [
            {
                'id': 'github-integration',
                'name': 'GitHub API Integration',
                'category': 'git',
                'downloadsToday': 41,
                'downloadsWeek': 198,
                'downloadsMonth': 456,
                'downloadsTotal': 1023
            }
        ],
        'templates': [
            {
                'id': 'nextjs-starter',
                'name': 'Next.js Starter Template',
                'category': 'frontend',
                'downloadsToday': 52,
                'downloadsWeek': 267,
                'downloadsMonth': 634,
                'downloadsTotal': 1387
            }
        ],
        'skills': [
            {
                'id': 'data-visualization',
                'name': 'Data Visualization Expert',
                'category': 'data-science',
                'downloadsToday': 38,
                'downloadsWeek': 201,
                'downloadsMonth': 512,
                'downloadsTotal': 1129
            },
            {
                'id': 'api-documentation',
                'name': 'API Documentation Generator',
                'category': 'documentation',
                'downloadsToday': 29,
                'downloadsWeek': 167,
                'downloadsMonth': 423,
                'downloadsTotal': 934
            }
        ]
    }

    return fallback_data.get(component_type, [])

def generate_fallback_trending_data():
    """Generate complete fallback trending data structure"""
    return {
        "lastUpdated": datetime.now().isoformat() + "Z",
        "trending": {
            "commands": [
                {
                    'id': 'react-component-generator',
                    'name': 'React Component Generator',
                    'category': 'frontend',
                    'downloadsToday': 127,
                    'downloadsWeek': 892,
                    'downloadsMonth': 2847,
                    'downloadsTotal': 5634
                },
                {
                    'id': 'api-endpoint-generator',
                    'name': 'API Endpoint Generator',
                    'category': 'backend',
                    'downloadsToday': 74,
                    'downloadsWeek': 389,
                    'downloadsMonth': 1089,
                    'downloadsTotal': 2834
                },
                {
                    'id': 'database-migration-system',
                    'name': 'Database Migration System',
                    'category': 'database',
                    'downloadsToday': 45,
                    'downloadsWeek': 234,
                    'downloadsMonth': 567,
                    'downloadsTotal': 1432
                },
                {
                    'id': 'docker-setup-wizard',
                    'name': 'Docker Setup Wizard',
                    'category': 'devops',
                    'downloadsToday': 89,
                    'downloadsWeek': 445,
                    'downloadsMonth': 1234,
                    'downloadsTotal': 2967
                },
                {
                    'id': 'unit-test-generator',
                    'name': 'Unit Test Generator',
                    'category': 'testing',
                    'downloadsToday': 56,
                    'downloadsWeek': 298,
                    'downloadsMonth': 789,
                    'downloadsTotal': 1876
                }
            ],
            "agents": [
                {
                    'id': 'react-expert',
                    'name': 'React Performance Expert',
                    'category': 'frontend',
                    'downloadsToday': 98,
                    'downloadsWeek': 567,
                    'downloadsMonth': 1456,
                    'downloadsTotal': 3245
                },
                {
                    'id': 'security-analyst',
                    'name': 'Security Code Analyst',
                    'category': 'security',
                    'downloadsToday': 112,
                    'downloadsWeek': 634,
                    'downloadsMonth': 1789,
                    'downloadsTotal': 4123
                },
                {
                    'id': 'api-architect',
                    'name': 'API Architecture Specialist',
                    'category': 'backend',
                    'downloadsToday': 67,
                    'downloadsWeek': 345,
                    'downloadsMonth': 923,
                    'downloadsTotal': 2456
                },
                {
                    'id': 'database-optimizer',
                    'name': 'Database Performance Optimizer',
                    'category': 'database',
                    'downloadsToday': 43,
                    'downloadsWeek': 198,
                    'downloadsMonth': 534,
                    'downloadsTotal': 1234
                }
            ],
            "settings": [
                {
                    'id': 'vscode-theme',
                    'name': 'Optimized VSCode Settings',
                    'category': 'editor',
                    'downloadsToday': 234,
                    'downloadsWeek': 1234,
                    'downloadsMonth': 3456,
                    'downloadsTotal': 7891
                },
                {
                    'id': 'eslint-config',
                    'name': 'Strict ESLint Configuration',
                    'category': 'linting',
                    'downloadsToday': 156,
                    'downloadsWeek': 789,
                    'downloadsMonth': 2134,
                    'downloadsTotal': 4567
                },
                {
                    'id': 'prettier-setup',
                    'name': 'Team Prettier Standards',
                    'category': 'formatting',
                    'downloadsToday': 134,
                    'downloadsWeek': 678,
                    'downloadsMonth': 1876,
                    'downloadsTotal': 3892
                }
            ],
            "hooks": [
                {
                    'id': 'pre-commit-tests',
                    'name': 'Pre-commit Test Runner',
                    'category': 'testing',
                    'downloadsToday': 87,
                    'downloadsWeek': 456,
                    'downloadsMonth': 1123,
                    'downloadsTotal': 2789
                },
                {
                    'id': 'code-formatter',
                    'name': 'Auto Code Formatter',
                    'category': 'formatting',
                    'downloadsToday': 76,
                    'downloadsWeek': 389,
                    'downloadsMonth': 934,
                    'downloadsTotal': 2134
                }
            ],
            "mcps": [
                {
                    'id': 'github-integration',
                    'name': 'GitHub API Integration',
                    'category': 'git',
                    'downloadsToday': 145,
                    'downloadsWeek': 723,
                    'downloadsMonth': 1987,
                    'downloadsTotal': 4321
                },
                {
                    'id': 'slack-notifications',
                    'name': 'Slack Notification System',
                    'category': 'communication',
                    'downloadsToday': 98,
                    'downloadsWeek': 456,
                    'downloadsMonth': 1234,
                    'downloadsTotal': 2987
                }
            ],
            "templates": [
                {
                    'id': 'nextjs-starter',
                    'name': 'Next.js Starter Template',
                    'category': 'frontend',
                    'downloadsToday': 189,
                    'downloadsWeek': 945,
                    'downloadsMonth': 2567,
                    'downloadsTotal': 5432
                },
                {
                    'id': 'express-api',
                    'name': 'Express API Template',
                    'category': 'backend',
                    'downloadsToday': 123,
                    'downloadsWeek': 612,
                    'downloadsMonth': 1678,
                    'downloadsTotal': 3456
                }
            ],
            "skills": [
                {
                    'id': 'data-visualization',
                    'name': 'Data Visualization Expert',
                    'category': 'data-science',
                    'downloadsToday': 87,
                    'downloadsWeek': 478,
                    'downloadsMonth': 1289,
                    'downloadsTotal': 2834
                },
                {
                    'id': 'api-documentation',
                    'name': 'API Documentation Generator',
                    'category': 'documentation',
                    'downloadsToday': 64,
                    'downloadsWeek': 356,
                    'downloadsMonth': 923,
                    'downloadsTotal': 2145
                },
                {
                    'id': 'code-review',
                    'name': 'Intelligent Code Reviewer',
                    'category': 'quality-assurance',
                    'downloadsToday': 101,
                    'downloadsWeek': 534,
                    'downloadsMonth': 1456,
                    'downloadsTotal': 3127
                }
            ]
        }
    }

if __name__ == "__main__":
    main()