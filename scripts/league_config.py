"""Read and update leagues.json, the one list of leagues shared by the syncs, the site and the workers."""
import json
import os
import re
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_FILE = os.path.join(ROOT, 'leagues.json')
MANAGERS_FILE = os.path.join(ROOT, 'managers_config.json')


def load():
    with open(CONFIG_FILE, 'r', encoding='utf-8') as f:
        return json.load(f)


def save(config):
    with open(CONFIG_FILE, 'w', encoding='utf-8') as f:
        json.dump(config, f, indent=2, ensure_ascii=False)
        f.write('\n')


def leagues(platform=None):
    return [lg for lg in load()['leagues'] if platform is None or lg['platform'] == platform]


def set_league_id(old_id, new_id):
    """Point the league currently stored as `old_id` at `new_id` (a Sleeper league renewing for a new season)."""
    config = load()
    for lg in config['leagues']:
        if lg['id'] == old_id:
            lg['id'] = new_id
    save(config)


def playoff_start(cfg, season):
    """First playoff week of a season from cfg['playoff_start_week'] {first season: week}: the latest key <= season wins."""
    weeks = (cfg or {}).get('playoff_start_week') or {}
    keys = [int(k) for k in weeks if int(k) <= season]
    return int(weeks[str(max(keys))]) if keys else 15


def record_str(wins, losses, ties=0):
    """A standings record: 'W-L', or 'W-L-T' when there are ties (the site reads both)."""
    return f"{wins}-{losses}-{ties}" if ties else f"{wins}-{losses}"


CENTRAL = ZoneInfo('America/Chicago')


def central_date(ms):
    """'M/D/YYYY' in US Central time for an epoch time in milliseconds (seconds also accepted), '' if missing.
    The leagues are in Central time, so a trade made at 9pm isn't dated the next day (UTC)."""
    try:
        v = float(ms)
    except (TypeError, ValueError):
        return ''
    if v <= 0:
        return ''
    if v < 1e11:   # seconds, not ms
        v *= 1000.0
    d = datetime.fromtimestamp(v / 1000.0, tz=timezone.utc).astimezone(CENTRAL)
    return f"{d.month}/{d.day}/{d.year}"


def manager_aliases():
    """(aliasOverrides, exactAliases) from managers_config.json, as the site reads them."""
    try:
        with open(MANAGERS_FILE, 'r', encoding='utf-8') as f:
            cfg = json.load(f)
    except (OSError, ValueError):
        cfg = {}
    return cfg.get('aliasOverrides') or {}, {k.lower(): v for k, v in (cfg.get('exactAliases') or {}).items()}


def master_owner(label, aliases=None):
    """The manager behind a team label, the same way getMasterOwner in index.html works it out:
    "Team Name (username)" -> username, with aliasOverrides (text in the label) and exactAliases applied."""
    overrides, exact = aliases or manager_aliases()
    text = str(label or '').strip()
    low = text.lower()
    for key, name in overrides.items():
        if key in low:
            return name
    m = re.search(r'\(([^)]+)\)\s*$', text)
    user = (m.group(1) if m else text).strip()
    return overrides.get(user.lower()) or exact.get(user.lower()) or user


def _max_rookie_rounds_table(cfg):
    """{int season: int rounds} from cfg['max_rookie_rounds'], skipping unreadable keys."""
    out = {}
    for k, v in ((cfg or {}).get('max_rookie_rounds') or {}).items():
        try:
            out[int(k)] = int(v)
        except (TypeError, ValueError):
            continue
    return out


def max_rookie_rounds(cfg, year):
    """Rookie-draft length in `year` from cfg['max_rookie_rounds'] {season: rounds}, or None if the
    league has no cap that year. The latest key <= year wins, the same way playoff_start_week works."""
    table = _max_rookie_rounds_table(cfg)
    try:
        year = int(year)
    except (TypeError, ValueError):
        return None
    keys = [k for k in table if k <= year]
    return table[max(keys)] if keys else None


def pick_is_removed(cfg, year, rnd):
    """True when this pick's year/round is past the league's rookie-draft length (void, not missing)."""
    cap = max_rookie_rounds(cfg, year)
    try:
        return cap is not None and int(rnd) > cap
    except (TypeError, ValueError):
        return False


def pick_removed_as_of(cfg, year, rnd, as_of):
    """True when this pick was already void on `as_of`. The cap takes effect on January 1 of the
    first configured season that makes this pick over the limit (so a 2022 trade of a 2025 4th
    still has its pick value: the league was still drafting five rounds then)."""
    if not pick_is_removed(cfg, year, rnd) or as_of is None:
        return False
    table = _max_rookie_rounds_table(cfg)
    year, rnd = int(year), int(rnd)
    starts = [k for k, cap in table.items() if k <= year and rnd > cap]
    if not starts:
        return False
    if hasattr(as_of, 'date') and not isinstance(as_of, date):
        as_of = as_of.date()
    return as_of >= date(min(starts), 1, 1)


def removed_pick_note(cfg, year=None):
    """Label appended to a voided traded pick, e.g. 'pick removed (league moved to 3 rounds)'."""
    cap = max_rookie_rounds(cfg, year) if year is not None else None
    if cap is None:
        caps = list(_max_rookie_rounds_table(cfg).values())
        cap = caps[-1] if caps else None
    return f"pick removed (league moved to {cap} rounds)" if cap else "pick removed"


# A traded pick that does not already carry a draft result or a removed note
_OPEN_PICK_RE = re.compile(
    r'(?<![\w-])(\d{4}) Round (\d+)\w* Pick(?: \(originally from (?:[^()]|\([^()]*\))*\))?(?=,|\])'
)


def mark_removed_picks(rows, cfg):
    """Append '-> pick removed (league moved to N rounds)' to voided traded picks in `rows`
    (a trade list or a full league block). Already-annotated items are left alone. Returns how many were marked."""
    if not _max_rookie_rounds_table(cfg):
        return 0
    added = 0

    def repl(m):
        nonlocal added
        if not pick_is_removed(cfg, m.group(1), m.group(2)):
            return m.group(0)
        added += 1
        return f"{m.group(0)} -> {removed_pick_note(cfg, m.group(1))}"

    for r in rows or []:
        if r and len(r) > 4 and ' received: [' in str(r[4]):
            r[4] = _OPEN_PICK_RE.sub(repl, str(r[4]))
    return added
