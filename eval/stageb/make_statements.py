"""Generates the 20 stage B test statements and their answer key (statements/key.json).

Everything is invented: no real account, person or transaction. Merchant descriptors name real
subscription services and chains because that is what bank statements print; the small local
businesses are made up. Phone numbers inside descriptors use the 555-01xx range.

Deterministic: the same seed gives byte-identical files.
Usage: python3 eval/stageb/make_statements.py
"""
import csv
import io
import json
import os
import random
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "statements")
SEED = 20261214


def ds(d):
    return d.isoformat()


def add_months(d, n, day=None):
    y, m = d.year, d.month + n
    while m > 12:
        y, m = y + 1, m - 12
    while m < 1:
        y, m = y - 1, m + 12
    last = (date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)).day
    return date(y, m, min(day or d.day, last))


# ---------------------------------------------------------------------------------------------
# Subscription catalog. amount in cents. sid = services.json id (None when not in the directory).
# ---------------------------------------------------------------------------------------------
CAT = {
    "netflix": dict(name="Netflix", sid="netflix", cat="video", kind="subscription", desc=["NETFLIX.COM 866-555-0143 CA", "NETFLIX.COM LOS GATOS CA"], rx=r"^NETFLIX", amt=1549),
    "spotify": dict(name="Spotify", sid="spotify", cat="music", kind="subscription", desc=["SPOTIFY USA 877-555-0161 NY"], rx=r"^SPOTIFY", amt=1199),
    "hulu": dict(name="Hulu", sid="hulu", cat="video", kind="subscription", desc=["HLU*Hulu 4K2M9P7Q1"], rx=r"^HLU\*|HULU", amt=999),
    "disney": dict(name="Disney+", sid="disney_plus", cat="video", kind="subscription", desc=["DISNEY PLUS 888-555-0118 CA"], rx=r"DISNEY ?PLUS", amt=1599),
    "max": dict(name="Max", sid="max", cat="video", kind="subscription", desc=["MAX.COM 855-555-0102 NY"], rx=r"^MAX\.COM", amt=1699),
    "peacock": dict(name="Peacock", sid="peacock", cat="video", kind="subscription", desc=["PEACOCK PREMIUM NEW YORK NY"], rx=r"^PEACOCK", amt=799),
    "ytp": dict(name="YouTube Premium", sid="youtube_premium", cat="video", kind="subscription", desc=["GOOGLE *YouTubePremium g.co/helppay#CA"], rx=r"YOUTUBE ?PREM", amt=1399),
    "gone": dict(name="Google One", sid="google_one", cat="storage", kind="subscription", desc=["GOOGLE *Google One g.co/helppay#CA"], rx=r"GOOGLE \*GOOGLE ONE", amt=299),
    "icloud": dict(name="iCloud+", sid="apple", cat="storage", kind="subscription", desc=["APPLE.COM/BILL 866-555-0177 CA"], rx=r"^APPLE\.COM/BILL", amt=299),
    "appletv": dict(name="Apple TV+", sid="apple", cat="video", kind="subscription", desc=["APPLE.COM/BILL 866-555-0177 CA"], rx=r"^APPLE\.COM/BILL", amt=999),
    "chatgpt": dict(name="ChatGPT Plus", sid="chatgpt", cat="software", kind="subscription", desc=["OPENAI *CHATGPT SUBSCR SAN FRANCISCO CA"], rx=r"OPENAI", amt=2000),
    "adobe": dict(name="Adobe", sid="adobe", cat="software", kind="subscription", desc=["ADOBE *CREATIVE CLD 408-555-0136 CA"], rx=r"^ADOBE", amt=2299),
    "dropbox": dict(name="Dropbox", sid="dropbox", cat="storage", kind="subscription", desc=["DROPBOX*7GH2K9QWL4 SAN FRANCISCO CA"], rx=r"^DROPBOX", amt=1199),
    "nyt": dict(name="New York Times", sid="nytimes", cat="news", kind="subscription", desc=["NYTIMES*NYTIMES DIGITAL 800-555-0193 NY"], rx=r"^NYTIMES", amt=2500),
    "planet": dict(name="Planet Fitness", sid="planet_fitness", cat="fitness", kind="subscription", desc=["PLANET FIT CLUB FEES 844-555-0180 NH"], rx=r"^PLANET FIT CLUB", amt=1500),
    "planet_annual": dict(name="Planet Fitness annual fee", sid="planet_fitness", cat="fitness", kind="subscription", desc=["PLANET FIT ANNUAL FEE 844-555-0180 NH"], rx=r"^PLANET FIT ANNUAL", amt=4900),
    "peloton": dict(name="Peloton", sid="peloton", cat="fitness", kind="subscription", desc=["PELOTON* MEMBERSHIP 866-555-0129 NY"], rx=r"^PELOTON", amt=4400),
    "classpass": dict(name="ClassPass", sid="classpass", cat="fitness", kind="subscription", desc=["CLASSPASS* MONTHLY NEW YORK NY"], rx=r"^CLASSPASS", amt=4900),
    "headspace": dict(name="Headspace", sid="headspace", cat="wellness", kind="subscription", desc=["HEADSPACE.COM SANTA MONICA CA"], rx=r"^HEADSPACE", amt=1299),
    "dashpass": dict(name="DoorDash DashPass", sid="dashpass", cat="food", kind="subscription", desc=["DOORDASH DASHPASS SAN FRANCISCO CA"], rx=r"DASHPASS", amt=999),
    "uberone": dict(name="Uber One", sid="uber_one", cat="food", kind="subscription", desc=["UBER *ONE MEMBERSHIP HELP.UBER.COM CA"], rx=r"UBER \*ONE", amt=999),
    "hellofresh": dict(name="HelloFresh", sid="hellofresh", cat="food", kind="subscription", desc=["HELLOFRESH 646-555-0163 NY"], rx=r"^HELLOFRESH", amt=7493),
    "prime": dict(name="Amazon Prime", sid="amazon_prime", cat="shopping", kind="subscription", desc=["Amazon Prime*7Q2W4E9R1 Amzn.com/bill WA"], rx=r"^AMAZON PRIME", amt=13900),
    "ms365": dict(name="Microsoft 365", sid="microsoft_365", cat="software", kind="subscription", desc=["MSFT *MICROSOFT 365 PERSONAL REDMOND WA"], rx=r"MICROSOFT 365", amt=9999),
    "duolingo": dict(name="Duolingo", sid="duolingo", cat="education", kind="subscription", desc=["DUOLINGO PITTSBURGH PA"], rx=r"^DUOLINGO", amt=8399),
    "costco": dict(name="Costco membership", sid="costco", cat="shopping", kind="subscription", desc=["COSTCO ANNUAL RENEWAL 800-555-0174 WA"], rx=r"^COSTCO ANNUAL", amt=6500),
    "calm": dict(name="Calm", sid="calm", cat="wellness", kind="subscription", desc=["CALM.COM SAN FRANCISCO CA"], rx=r"^CALM\.COM", amt=6999),
    "nintendo": dict(name="Nintendo Switch Online", sid="nintendo_online", cat="gaming", kind="subscription", desc=["NINTENDO CA1234567 REDMOND WA"], rx=r"^NINTENDO", amt=1999),
    "tvb": dict(name="TVB Anywhere", sid="tvb_anywhere", cat="video", kind="subscription", desc=["TVB ANYWHERE HONG KONG HK"], rx=r"^TVB ANYWHERE", fx=("HKD", 6800, 0.1282)),
    "iqiyi": dict(name="iQIYI", sid="iqiyi", cat="video", kind="subscription", desc=["IQIYI.COM SINGAPORE SG"], rx=r"^IQIYI", amt=899),
    "kkbox": dict(name="KKBOX", sid="kkbox", cat="music", kind="subscription", desc=["KKBOX TAIPEI TW"], rx=r"^KKBOX", fx=("TWD", 14900, 0.0312)),
    "tmobile": dict(name="T-Mobile", sid="tmobile", cat="phone", kind="bill", desc=["T-MOBILE*AUTO PAY 800-555-0137 WA"], rx=r"^T-MOBILE", amt=14000),
    "verizon": dict(name="Verizon", sid="verizon", cat="phone", kind="bill", desc=["VERIZON WRLS P2604-01 800-555-0122 NJ"], rx=r"^VERIZON", amt=8500),
    "xfinity": dict(name="Xfinity", sid="xfinity", cat="internet", kind="bill", desc=["COMCAST XFINITY 800-555-0150 PA"], rx=r"XFINITY", amt=8000),
    "spectrum": dict(name="Spectrum", sid="spectrum", cat="internet", kind="bill", desc=["SPECTRUM 855-555-0119 MO"], rx=r"^SPECTRUM", amt=7499),
    "socalgas": dict(name="SoCalGas", sid="socalgas", cat="utilities", kind="bill", desc=["SOCALGAS 800-555-0127 CA"], rx=r"^SOCALGAS", amt=4800, varies=0.35),
    "geico": dict(name="GEICO", sid="geico", cat="insurance", kind="bill", desc=["GEICO *AUTO 800-555-0141 DC"], rx=r"^GEICO", amt=13820),
    "statefarm": dict(name="State Farm", sid="state_farm", cat="insurance", kind="bill", desc=["STATE FARM RO 27 800-555-0131 IL"], rx=r"^STATE FARM", amt=11250),
    # Not in the directory.
    "pianoweekly": dict(name="Sunset Piano Studio", sid=None, cat="education", kind="subscription", desc=["SQ *SUNSET PIANO STUDIO"], rx=r"SUNSET PIANO", amt=4500),
    "freshcrate": dict(name="FreshCrate Meals", sid=None, cat="food", kind="subscription", desc=["PAYPAL *FRESHCRATE MEALS"], rx=r"FRESHCRATE", amt=5999),
    "cleansweep": dict(name="CleanSweep Home Services", sid=None, cat="home", kind="subscription", desc=["CLEANSWEEP HOME SVCS 626-555-0108 CA"], rx=r"^CLEANSWEEP", amt=14000),
    "pest": dict(name="Alder Bay Pest Control", sid=None, cat="home", kind="subscription", desc=["SQ *ALDER BAY PEST CONTROL"], rx=r"ALDER BAY PEST", amt=9500),
    "water": dict(name="Maple Valley Water District", sid=None, cat="utilities", kind="bill", desc=["MAPLE VALLEY WATER DIST 626-555-0190 CA"], rx=r"^MAPLE VALLEY WATER", amt=6200, varies=0.25),
    "karate": dict(name="Westside Martial Arts", sid=None, cat="fitness", kind="subscription", desc=["WESTSIDE MARTIAL ARTS 310-555-0125 CA"], rx=r"^WESTSIDE MARTIAL", amt=16500),
    "fotovault": dict(name="FotoVault", sid=None, cat="storage", kind="subscription", desc=["WWW.FOTOVAULT.COM RENEWAL"], rx=r"FOTOVAULT", amt=4999),
    "museum": dict(name="Harborview Museum membership", sid=None, cat="other", kind="subscription", desc=["SQ *HARBORVIEW MUSEUM ANNUAL"], rx=r"HARBORVIEW MUSEUM", amt=12000),
    "fotobox": dict(name="Fotobox", sid=None, cat="software", kind="subscription", desc=["FOTOBOX GMBH BERLIN DE"], rx=r"^FOTOBOX", fx=("EUR", 799, 1.081)),
    "lingoly": dict(name="Lingoly", sid=None, cat="education", kind="subscription", desc=["LINGOLY LTD LONDON GB"], rx=r"^LINGOLY", fx=("GBP", 699, 1.268)),
    "figma": dict(name="Figma", sid=None, cat="software", kind="subscription", desc=["FIGMA MONTHLY RENEWAL SAN FRANCISCO CA"], rx=r"^FIGMA", amt=1600),
    "zwift": dict(name="Zwift", sid=None, cat="fitness", kind="subscription", desc=["ZWIFT INC 855-555-0114 CA"], rx=r"^ZWIFT", amt=1999),
    "barkbox": dict(name="BarkBox", sid=None, cat="shopping", kind="subscription", desc=["BARKBOX* 855-555-0149 NY"], rx=r"^BARKBOX", amt=3500),
    "life360": dict(name="Life360", sid=None, cat="software", kind="subscription", desc=["LIFE360 SAN FRANCISCO CA"], rx=r"^LIFE360", amt=1499),
    "goodrx": dict(name="GoodRx Gold", sid=None, cat="wellness", kind="subscription", desc=["GOODRX GOLD SANTA MONICA CA"], rx=r"^GOODRX", amt=999),
    "pantry": dict(name="Sunrise Pantry Box", sid=None, cat="groceries", kind="subscription", desc=["TST* SUNRISE PANTRY BOX"], rx=r"SUNRISE PANTRY", amt=3800),
    "parkpermit": dict(name="Alder Bay residential parking permit", sid=None, cat="transport", kind="bill", desc=["CITY OF ALDER BAY PERMIT RENEWAL"], rx=r"ALDER BAY PERMIT", amt=4600),
}

# ---------------------------------------------------------------------------------------------
# Noise merchants: (descriptor template, mean visits per month, low, high in dollars, credit?)
# {n} is a random store number, {r} a random reference code. Frequent merchants have random amounts.
# ---------------------------------------------------------------------------------------------
NOISE = [
    ("TRADER JOE S #{n} LOS ANGELES CA", 4.0, 18, 140), ("H MART LOS ANGELES", 2.0, 25, 160), ("99 RANCH MARKET #{n} ARCADIA CA", 1.5, 20, 120),
    ("SAFEWAY #{n}", 1.5, 15, 110), ("WHOLEFDS LAX #{n}", 1.2, 12, 95), ("COSTCO WHSE #{n}", 0.9, 60, 320), ("TARGET 000{n}", 1.5, 9, 140),
    ("CVS/PHARMACY #{n}", 1.0, 5, 60), ("WALGREENS #{n}", 0.6, 4, 45), ("SHELL OIL {n}", 2.5, 30, 72), ("CHEVRON {n}", 1.2, 28, 70),
    ("UBER *TRIP HELP.UBER.COM CA", 3.0, 8, 46), ("UBER *EATS PENDING", 2.0, 18, 64), ("LYFT *RIDE SUN 3PM", 1.0, 9, 38),
    ("DOORDASH*{place}", 1.2, 16, 58), ("AMZN MKTP US*{r} Amzn.com/bill WA", 3.0, 7, 120), ("STARBUCKS STORE {n}", 4.0, 4, 16),
    ("SQ *BLUE BOTTLE COFFEE", 1.5, 5, 18), ("TST* {rest}", 2.5, 18, 95), ("SQ *{cafe}", 1.5, 6, 30), ("CHIPOTLE {n}", 1.2, 11, 32),
    ("IN N OUT BURGER {n}", 0.8, 9, 28), ("MCDONALD'S F{n}", 0.8, 6, 18), ("PANDA EXPRESS #{n}", 0.7, 10, 30), ("HOME DEPOT #{n}", 0.5, 12, 180),
    ("IKEA BURBANK", 0.15, 40, 400), ("APPLE.COM/BILL 866-555-0177 CA", 0.5, 2, 9), ("GOOGLE *Google Play g.co/helppay#CA", 0.4, 2, 12),
    ("PAYPAL *EBAY {r}", 0.3, 12, 90), ("STEAMGAMES.COM 425-555-0170 WA", 0.3, 5, 60), ("REI #{n} ", 0.15, 25, 220), ("UNIQLO USA {n}", 0.3, 20, 110),
    ("METRO TAP CARD RELOAD", 0.6, 5, 40), ("PARKING LOT {n} DOWNTOWN", 0.8, 4, 22), ("SPROUTS FARMERS MKT #{n}", 0.8, 14, 90),
    ("DAISO #{n}", 0.4, 6, 40), ("BOBA GUYS {n}", 1.0, 6, 14), ("FIVE GUYS {n}", 0.3, 14, 34), ("ROSS STORES #{n}", 0.3, 15, 80),
]
RESTS = ["GOLDEN DRAGON KITCHEN", "PHO SAIGON NOODLE", "MAMA LUCIA TRATTORIA", "TACOS EL GUERO", "SEOUL GARDEN BBQ", "SAKURA RAMEN HOUSE",
         "THE CORNER BISTRO", "LUCKY DUMPLING", "BANGKOK BASIL", "HARBOR FISH GRILL", "SUNSET BURGER CO", "NOODLE ALLEY"]
CAFES = ["MORNING DOVE CAFE", "LITTLE OAK COFFEE", "PAPER LANTERN TEA", "HILLTOP BAKERY", "BLUE DOOR CAFE", "FERN AND FIG"]
PLACES = ["GOLDENDRAGON", "TACOSELGUERO", "PHOSAIGON", "SAKURARAMEN", "LUCKYDUMPLING"]

CREDIT_NOISE = [("PAYROLL DEPOSIT {emp}", "payroll"), ("ZELLE FROM {who}", "zelle_in"), ("VENMO CASHOUT", "venmo_in")]
DEBIT_FIXED = [("ZELLE TO {land} RENT", "rent"), ("ONLINE TRANSFER TO SAVINGS {acct}", "save"), ("VENMO PAYMENT {r}", "venmo"), ("ATM WITHDRAWAL {n} MAIN ST", "atm")]
EMPLOYERS = ["NORTHWIND LOGISTICS", "BRIGHTPATH CLINIC", "ALDER BAY SCHOOLS", "MAPLE CIVIC CO"]
WHO = ["K WONG", "M CHEN", "J LIU", "S PARK", "A NGUYEN"]
LAND = ["CHEN M", "PARKVIEW APTS", "LEE PROPERTIES", "OAKWOOD MGMT"]


def code(rng, n=9):
    return "".join(rng.choice("ABCDEFGHJKLMNPQRSTUVWXYZ0123456789") for _ in range(n))


# ---------------------------------------------------------------------------------------------
# File specs. Each plant: (catalog id, options). Options:
#   cad: weekly | biweekly | monthly | quarterly | yearly (default monthly)
#   day: billing day of month; jitter: +/- days of random drift (irregular billing)
#   start / stop: month offsets from the first month (stop = last billed month index)
#   rise: (month index, new cents); trial: cents of the trial charge (0 or 100)
#   refund: month index whose charge is refunded a few days later
#   amt: override cents; desc: override descriptor index; tag: suffix for the key id
#   yearly_on: month index for a yearly charge; yearly_days: days before end for renewal checks
# ---------------------------------------------------------------------------------------------
FILES = [
    dict(shape="basic_neg", months=12, end="2026-11-30", plants=[
        ("netflix", dict(day=7, rise=(4, 1799))), ("spotify", dict(day=12)), ("icloud", dict(day=3)), ("appletv", dict(day=19)),
        ("chatgpt", dict(day=22)), ("prime", dict(cad="yearly", yearly_on=2)), ("tmobile", dict(day=25)), ("pianoweekly", dict(cad="weekly", start=7)),
    ], coffee_trap=True),
    dict(shape="card_pos", months=9, end="2026-12-05", plants=[
        ("hulu", dict(day=10, trial=0, start=2)), ("disney", dict(day=15)), ("ytp", dict(day=5)), ("gone", dict(day=28)),
        ("dashpass", dict(day=9, stop=4)), ("costco", dict(cad="yearly", yearly_on=7)), ("figma", dict(day=1, jitter=2)),
    ]),
    dict(shape="debit_credit", months=14, end="2026-11-28", plants=[
        ("spotify", dict(day=4, tag="a")), ("spotify", dict(day=21, amt=1699, start=6, desc_over="Spotify P3B7D2K9Q", tag="b")),
        ("planet", dict(day=17, rise=(9, 2500))), ("planet_annual", dict(cad="yearly", yearly_on=8)), ("xfinity", dict(day=11, rise=(10, 8500))),
        ("ms365", dict(cad="yearly", yearly_on=3)), ("water", dict(day=20, jitter=3)), ("cleansweep", dict(cad="biweekly")),
    ]),
    dict(shape="semicolon_dmy", months=8, end="2026-11-20", plants=[
        ("fotobox", dict(day=2)), ("lingoly", dict(day=14)), ("netflix", dict(day=27)), ("adobe", dict(day=6, jitter=3)), ("headspace", dict(day=18, stop=3)),
        ("calm", dict(cad="yearly", yearly_on=1)), ("verizon", dict(day=23)),
    ], fx_fee=True),
    dict(shape="chinese_bom", months=12, end="2026-12-10", plants=[
        ("tvb", dict(day=8)), ("iqiyi", dict(day=16)), ("kkbox", dict(day=26)), ("icloud", dict(day=1)), ("ytp", dict(day=13, rise=(7, 1599))),
        ("tmobile", dict(day=19)), ("costco", dict(cad="yearly", yearly_on=10)),
    ], fx_fee=True),
    dict(shape="quoted_mon", months=10, end="2026-11-30", plants=[
        ("max", dict(day=31)), ("peacock", dict(day=5, trial=0, start=3)), ("nyt", dict(cad="every4w", amt=400, rise=(5, 2500))),
        ("peloton", dict(day=8, stop=5)), ("zwift", dict(day=14)), ("geico", dict(day=1, jitter=2)), ("museum", dict(cad="yearly", yearly_on=4)),
    ]),
    dict(shape="tab_parens", months=6, end="2026-12-01", plants=[
        ("chatgpt", dict(day=9)), ("dropbox", dict(day=19, refund=2)), ("hellofresh", dict(cad="weekly", stop_days=40)), ("uberone", dict(day=24)),
        ("life360", dict(day=3, start=4)), ("spotify", dict(day=11)),
    ]),
    dict(shape="cp1252", months=11, end="2026-11-25", plants=[
        ("netflix", dict(day=15)), ("socalgas", dict(day=6, jitter=2)), ("water", dict(day=22, jitter=2)), ("karate", dict(day=1)),
        ("pest", dict(cad="quarterly", day=12)), ("disney", dict(day=3, rise=(6, 1899))), ("duolingo", dict(cad="yearly", yearly_on=0)),
    ]),
    dict(shape="basic_neg", months=13, end="2026-12-08", plants=[
        ("prime", dict(cad="yearly", yearly_on=0, twice=True)), ("netflix", dict(day=21, rise=(8, 1799))), ("classpass", dict(day=2, stop=7)),
        ("goodrx", dict(day=10)), ("barkbox", dict(day=17, jitter=3)), ("statefarm", dict(day=28)), ("spectrum", dict(day=14)),
        ("gone", dict(day=7, rise=(5, 399))), ("fotovault", dict(cad="yearly", yearly_on=11)),
    ], coffee_trap=True),
    dict(shape="card_pos", months=7, end="2026-11-29", plants=[
        ("adobe", dict(day=12)), ("figma", dict(day=12)), ("chatgpt", dict(day=12)), ("dropbox", dict(day=12, rise=(4, 1249))),
        ("nintendo", dict(day=20, stop=2)), ("headspace", dict(day=4, trial=100, start=2)),
    ]),
    dict(shape="debit_credit", months=6, end="2026-11-30", plants=[
        ("tmobile", dict(day=27, amt=16500)), ("water", dict(day=9, jitter=2)), ("socalgas", dict(day=15, jitter=3)), ("karate", dict(day=5, jitter=2)),
        ("cleansweep", dict(cad="biweekly", amt=12000)), ("pantry", dict(cad="biweekly", start_days=60)),
    ]),
    dict(shape="semicolon_dmy", months=14, end="2026-12-02", plants=[
        ("lingoly", dict(day=28)), ("netflix", dict(day=9, rise=(6, 1799))), ("hulu", dict(day=20, stop=8)), ("max", dict(day=20, start=9)),
        ("duolingo", dict(cad="yearly", yearly_on=1, twice=True)), ("fotobox", dict(day=5, stop=10)),
    ], fx_fee=True),
    dict(shape="chinese_bom", months=9, end="2026-11-27", plants=[
        ("iqiyi", dict(day=1, rise=(6, 1099))), ("tvb", dict(day=19, stop=4)), ("spotify", dict(day=6)), ("appletv", dict(day=23)), ("icloud", dict(day=23)),
        ("verizon", dict(day=12)), ("parkpermit", dict(cad="yearly", yearly_on=5)),
    ], fx_fee=True),
    dict(shape="quoted_mon", months=12, end="2026-12-09", plants=[
        ("ytp", dict(day=2)), ("ytp", dict(day=16, tag="b", start=8)), ("peloton", dict(day=13, rise=(7, 4400), amt=3900)), ("freshcrate", dict(cad="weekly", stop_days=70)),
        ("xfinity", dict(day=26)), ("calm", dict(cad="yearly", yearly_on=10)), ("zwift", dict(day=29, trial=0, start=6)),
    ]),
    dict(shape="tab_parens", months=10, end="2026-11-26", plants=[
        ("netflix", dict(day=18)), ("disney", dict(day=18)), ("hulu", dict(day=18)), ("max", dict(day=18, stop=6)), ("peacock", dict(day=2, rise=(5, 829))),
        ("uberone", dict(day=7, refund=5)), ("ms365", dict(cad="yearly", yearly_on=9)),
    ], coffee_trap=True),
    dict(shape="cp1252", months=8, end="2026-12-04", plants=[
        ("chatgpt", dict(day=30)), ("barkbox", dict(day=8)), ("goodrx", dict(day=21, stop=4)), ("geico", dict(day=17)),
        ("pianoweekly", dict(cad="weekly", amt=5000)), ("pest", dict(cad="quarterly", day=25)),
    ]),
    dict(shape="basic_neg", months=7, end="2026-11-24", plants=[
        ("spotify", dict(day=1, jitter=3)), ("gone", dict(day=1, jitter=3)), ("classpass", dict(day=15, rise=(4, 5900))), ("life360", dict(day=26)),
        ("dashpass", dict(day=11, trial=0, start=2)), ("museum", dict(cad="yearly", yearly_on=3)),
    ]),
    dict(shape="card_pos", months=12, end="2026-12-07", plants=[
        ("netflix", dict(day=29)), ("netflix", dict(day=4, amt=799, start=5, tag="b")), ("appletv", dict(day=14, rise=(7, 1299))),
        ("prime", dict(cad="yearly", yearly_on=4)), ("nyt", dict(cad="every4w", amt=2500)), ("hellofresh", dict(cad="weekly", start_days=120)),
    ]),
    dict(shape="debit_credit", months=10, end="2026-11-30", plants=[
        ("statefarm", dict(day=3)), ("spectrum", dict(day=18, rise=(6, 7999))), ("water", dict(day=27, jitter=2)), ("tmobile", dict(day=8)),
        ("karate", dict(day=1, stop=5)), ("parkpermit", dict(cad="yearly", yearly_on=2)), ("kkbox", dict(day=12)),
    ], fx_fee=True),
    dict(shape="chinese_bom", months=6, end="2026-11-18", plants=[
        ("tvb", dict(day=5)), ("icloud", dict(day=9, rise=(4, 999), amt=299)), ("ytp", dict(day=21)), ("chatgpt", dict(day=17)), ("pantry", dict(cad="biweekly")),
    ], fx_fee=True),
]

assert len(FILES) == 20

SHAPES = {
    "basic_neg": "date,description,amount; ISO dates; charges negative",
    "card_pos": "Transaction Date,Post Date,Description,Category,Type,Amount; MM/DD/YYYY; card export, charges positive and payments negative",
    "debit_credit": "two preamble lines; Posting Date,Description,Debit,Credit,Balance; MM/DD/YYYY",
    "semicolon_dmy": "Date;Description;Amount; DD/MM/YYYY; comma decimals; charges negative",
    "chinese_bom": "UTF-8 with BOM; 交易日期,描述,金額,餘額; YYYY/MM/DD; charges negative",
    "quoted_mon": "every field quoted; \"Mon DD, YYYY\" dates; amounts like -$15.49",
    "tab_parens": "tab separated; Trans. Date, Description, Amount; MM/DD/YY; charges positive like $15.49, credits in parentheses",
    "cp1252": "Windows-1252 encoding; Date,Payee,Withdrawals,Deposits,Balance; MM/DD/YYYY; accented merchant names",
}


def gen_file(idx, spec, rng):
    end = date.fromisoformat(spec["end"])
    months = spec["months"]
    start = add_months(end, -months) + timedelta(days=1)
    rows = []  # (date, desc, cents) charges negative
    planted = []
    traps = []

    def month_dates(day, m0, m1, jitter):
        out = []
        for k in range(m0, m1 + 1):
            first = add_months(date(start.year, start.month, 1), k + (1 if start.day > day else 0))
            d = add_months(first, 0, day)
            if jitter:
                d = d + timedelta(days=rng.randint(-jitter, jitter))
            if start <= d <= end:
                out.append(d)
        return out

    nmonths_total = months + 1
    for cid, o in spec["plants"]:
        c = CAT[cid]
        cad = o.get("cad", "monthly")
        desc = o.get("desc_over") or c["desc"][0]
        amt = o.get("amt", c.get("amt"))
        charges = []  # (date, cents, desc)
        notes = []
        flags = []
        if cad == "monthly":
            day = o.get("day", 15)
            m0 = o.get("start", 0)
            m1 = o.get("stop", nmonths_total)
            ds_ = month_dates(day, m0, m1, o.get("jitter", 0))
            if day >= 29:
                notes.append(f"billed on day {day}, moves to the month's last day in shorter months")
            if o.get("jitter"):
                notes.append(f"billing day drifts by up to {o['jitter']} days")
            for k, d in enumerate(ds_):
                a = amt
                if o.get("rise") and k >= 0:
                    rm, new = o["rise"]
                    # rise applies from the rm-th month of the whole file
                    if (d.year - start.year) * 12 + d.month - start.month >= rm:
                        a = new
                if "fx" in c:
                    curr, foreign, rate = c["fx"]
                    a = round(foreign / 100 * rate * (1 + rng.uniform(-0.012, 0.012)) * 100)
                if "varies" in c:
                    a = round(amt * (1 + rng.uniform(-c["varies"], c["varies"])))
                charges.append((d, a, c["desc"][k % len(c["desc"])] if not o.get("desc_over") else desc))
        elif cad == "every4w":
            first = start + timedelta(days=rng.randint(2, 10))
            d = first
            k = 0
            while d <= end:
                a = amt
                if o.get("rise"):
                    rm, new = o["rise"]
                    if (d.year - start.year) * 12 + d.month - start.month >= rm:
                        a = new
                charges.append((d, a, desc))
                d += timedelta(days=28)
                k += 1
            notes.append("billed every 28 days, which the spec's cadence table counts as monthly")
            cad = "monthly"
        elif cad in ("weekly", "biweekly"):
            step = 7 if cad == "weekly" else 14
            d0 = start + timedelta(days=o.get("start_days", 0) + rng.randint(0, step - 1))
            if "start" in o:
                d0 = add_months(start, o["start"]) + timedelta(days=rng.randint(0, 6))
            last = end - timedelta(days=o["stop_days"]) if "stop_days" in o else end
            d = d0
            while d <= last:
                charges.append((d, amt, desc))
                d += timedelta(days=step)
        elif cad == "quarterly":
            day = o.get("day", 10)
            ds_ = month_dates(day, 0, nmonths_total, 0)
            ds_ = ds_[rng.randint(0, 2)::3]
            charges = [(d, amt, desc) for d in ds_]
        elif cad == "yearly":
            first_month = date(start.year, start.month, 1)
            d = add_months(first_month, o["yearly_on"], rng.randint(3, 26))
            if d < start:
                d = start + timedelta(days=3)
            charges.append((d, amt, desc))
            if o.get("twice"):
                d2 = add_months(d, 12)
                assert d2 <= end, (idx, cid)
                charges.append((d2, amt, desc))
        # Trial: a tiny charge before the first full charge.
        if "trial" in o:
            first = charges[0][0]
            td = first - timedelta(days=rng.randint(14, 30))
            assert td >= start, (idx, cid)
            rows.append((td, desc, -o["trial"]))
            flags.append("trial")
            notes.append(f"trial charge of {o['trial'] / 100:.2f} on {ds(td)}")
        for d, a, dsc in charges:
            rows.append((d, dsc, -a))
        refunds = []
        if "refund" in o:
            d, a, dsc = charges[o["refund"]]
            rd = d + timedelta(days=rng.randint(2, 6))
            rows.append((rd, dsc, a))
            refunds.append({"date": ds(rd), "amount": a / 100})
            notes.append("one charge refunded in full a few days later")
        if "fx" in c:
            notes.append(f"billed in {c['fx'][0]}, so the dollar amount moves a little each month")
            if spec.get("fx_fee"):
                for d, a, dsc in charges:
                    rows.append((d, "FOREIGN TRANSACTION FEE", -max(1, round(a * 0.03))))
        if "varies" in c:
            notes.append("amount varies with usage")
        # Expected flags (spec flags only).
        amounts = [a for _, a, _ in charges]
        period = {"weekly": 7, "biweekly": 14, "monthly": 30.44, "quarterly": 91.3, "yearly": 365.25}[cad]
        last = charges[-1][0]
        if o.get("rise"):
            rm, new = o["rise"]
            old = amt
            if new - old >= 50 and (new - old) / old >= 0.02:
                flags.append("price_rise")
            rise_d = next(d for d, a, _ in charges if a == new)
            n_old = sum(1 for d, a, _ in charges if d < rise_d)
            n_new = len(charges) - n_old
            assert n_old >= 3 and n_new >= 2, (idx, cid, n_old, n_new)
        if (end - last).days > 2.5 * period and cad != "yearly":
            flags.append("cancelled")
        elif cad != "yearly":
            assert (end - last).days <= 1.2 * period, (idx, cid, ds(last), (end - last).days)
        if cad == "yearly":
            nxt = last + timedelta(days=365)
            gap = (nxt - end).days
            assert gap > 0, (idx, cid)
            assert gap <= 50 or gap >= 80, (idx, cid, gap)
            if gap <= 60:
                flags.append("renews_soon")
            if len(charges) == 1:
                flags.append("probably_yearly")
        pid = f"s{idx:02d}-{cid}" + (f"-{o['tag']}" if o.get("tag") else "")
        entry = dict(id=pid, name=c["name"], service_id=c["sid"], in_directory=c["sid"] is not None, kind=c["kind"], category=c["cat"],
                     descriptor_example=charges[0][2], descriptor_regex=c["rx"] if not o.get("desc_over") else "^SPOTIFY P3B7",
                     cadence=cad, charges=len(charges), first_charge=ds(charges[0][0]), last_charge=ds(last),
                     amounts=sorted({a / 100 for a in amounts}), latest_amount=amounts[-1] / 100, flags=flags)
        if o.get("rise"):
            entry["price_change"] = {"from": amt / 100, "to": o["rise"][1] / 100, "first_new_charge": ds(rise_d)}
            if "price_rise" not in flags:
                notes.append("price change below the 2% and 0.50 bar, so no price_rise flag is expected")
        if refunds:
            entry["refunds"] = refunds
        if "fx" in c:
            entry["foreign_currency"] = c["fx"][0]
        entry["notes"] = "; ".join(notes)
        planted.append(entry)
    # Duplicates: same service planted twice, overlapping.
    by_name = {}
    for p in planted:
        by_name.setdefault(p["name"], []).append(p)
    for name, ps in by_name.items():
        if len(ps) == 2 and ps[0]["service_id"] != "apple":
            a, b = ps
            if a["first_charge"] <= b["last_charge"] and b["first_charge"] <= a["last_charge"]:
                for p in ps:
                    p["flags"].append("duplicate")
            else:
                for p in ps:
                    p["notes"] = (p["notes"] + "; " if p["notes"] else "") + "same service again later, after the earlier one stopped: not a duplicate"
    if spec.get("fx_fee"):
        traps.append({"descriptor_regex": "^FOREIGN TRANSACTION FEE", "why": "card fee added to each foreign-currency charge; recurring but not a subscription"})

    # Noise.
    target = rng.randint(max(300, months * 38), min(900, months * 68))
    is_card = spec["shape"] in ("card_pos", "tab_parens")
    if not is_card:
        emp = rng.choice(EMPLOYERS)
        pay = rng.randint(2100, 4200) * 100 + rng.choice([0, 37, 50, 82])
        d = start + timedelta(days=rng.randint(0, 13))
        while d <= end:
            rows.append((d, f"PAYROLL DEPOSIT {emp}", pay))
            d += timedelta(days=14)
        land = rng.choice(LAND)
        rent = rng.randint(14, 30) * 10000
        for k in range(months + 1):
            d = add_months(date(start.year, start.month, 1), k, 1)
            if start <= d <= end:
                rows.append((d, f"ZELLE TO {land} RENT", -rent))
    else:
        d = start + timedelta(days=rng.randint(5, 20))
        while d <= end:
            rows.append((d, "AUTOMATIC PAYMENT - THANK YOU", rng.randint(300, 2500) * 100 + rng.randint(0, 99)))
            d = add_months(d, 1)
    # Edge rows so the data covers the whole span.
    rows.append((start, "STARBUCKS STORE 0418", -rng.randint(400, 900)))
    rows.append((end, "TRADER JOE S #0552 LOS ANGELES CA", -rng.randint(2000, 9000)))
    days = (end - start).days + 1
    weights = [w for _, w, _, _ in NOISE]
    seen = set()
    if spec.get("coffee_trap"):
        # The same drink at the same price, bought on irregular days: recurring amount, not a subscription.
        for k in range(rng.randint(7, 10)):
            rows.append((start + timedelta(days=rng.randrange(days)), "STARBUCKS STORE 0418", -575))
        seen.add(("STARBUCKS STORE {n}", 575))
        traps.append({"descriptor_regex": "^STARBUCKS", "amount": 5.75, "why": "the same coffee order bought on irregular days; same amount, no cadence"})
    while len(rows) < target:
        t, w, lo, hi = rng.choices(NOISE, weights=weights)[0]
        rest = rng.choice(RESTS)
        cafe = rng.choice(CAFES)
        dsc = t.format(n=rng.randint(100, 9999), r=code(rng), rest=rest, cafe=cafe, place=rng.choice(PLACES))
        d = start + timedelta(days=rng.randrange(days))
        cents = rng.randint(lo * 100, hi * 100)
        # Noise amounts never repeat within one merchant, so no accidental series appears.
        mkey = (t.format(n="", r="", rest=rest, cafe=cafe, place=""), cents)
        if mkey in seen or (t.startswith("STARBUCKS") and cents == 575):
            continue
        seen.add(mkey)
        rows.append((d, dsc, -cents))
        if rng.random() < 0.012 and not dsc.startswith(("APPLE", "GOOGLE")):
            rows.append((d + timedelta(days=rng.randint(1, 8)), dsc, cents))  # store return
        if not is_card and rng.random() < 0.01:
            rows.append((d, f"ZELLE FROM {rng.choice(WHO)}", rng.randint(20, 300) * 100))
        if not is_card and rng.random() < 0.006:
            rows.append((d, f"ATM WITHDRAWAL {rng.randint(1000, 9999)} MAIN ST", -rng.choice([4000, 6000, 10000, 20000])))
        if not is_card and rng.random() < 0.006:
            rows.append((d, f"VENMO PAYMENT {code(rng, 10)}", -rng.randint(10, 150) * 100))
    rows = [r for r in rows if start <= r[0] <= end]
    rows.sort(key=lambda r: (r[0], r[1]))
    return rows, planted, traps, start, end


def money(c):
    return f"{c / 100:.2f}"


def write(shape, rows, path, rng):
    buf = io.StringIO()
    if shape == "basic_neg":
        w = csv.writer(buf, lineterminator="\n")
        w.writerow(["date", "description", "amount"])
        for d, s, c in rows:
            w.writerow([ds(d), s, money(c)])
        data = buf.getvalue().encode("utf-8")
    elif shape == "card_pos":
        w = csv.writer(buf, lineterminator="\r\n")
        w.writerow(["Transaction Date", "Post Date", "Description", "Category", "Type", "Amount"])
        for d, s, c in sorted(rows, key=lambda r: r[0], reverse=True):
            post = d + timedelta(days=rng.choice([0, 1, 1, 2]))
            typ = "Payment" if s.startswith("AUTOMATIC PAYMENT") else ("Return" if c > 0 else "Sale")
            catg = "Shopping" if typ == "Sale" else ""
            w.writerow([d.strftime("%m/%d/%Y"), post.strftime("%m/%d/%Y"), s, catg, typ, money(-c)])
        data = buf.getvalue().encode("utf-8")
    elif shape == "debit_credit":
        w = csv.writer(buf, lineterminator="\n")
        buf.write("Account Summary,Checking ****4821,,,\n")
        buf.write("Statement generated,TEST DATA NOT A REAL STATEMENT,,,\n")
        w.writerow(["Posting Date", "Description", "Debit", "Credit", "Balance"])
        bal = 520000
        for d, s, c in rows:
            bal += c
            w.writerow([d.strftime("%m/%d/%Y"), s, money(-c) if c <= 0 else "", money(c) if c > 0 else "", money(bal)])
        data = buf.getvalue().encode("utf-8")
    elif shape == "semicolon_dmy":
        w = csv.writer(buf, delimiter=";", lineterminator="\n")
        w.writerow(["Date", "Description", "Amount"])
        for d, s, c in rows:
            w.writerow([d.strftime("%d/%m/%Y"), s, money(c).replace(".", ",")])
        data = buf.getvalue().encode("utf-8")
    elif shape == "chinese_bom":
        w = csv.writer(buf, lineterminator="\r\n")
        w.writerow(["交易日期", "描述", "金額", "餘額"])
        bal = 880000
        for d, s, c in rows:
            bal += c
            w.writerow([d.strftime("%Y/%m/%d"), s, money(c), money(bal)])
        data = "﻿".encode("utf-8") + buf.getvalue().encode("utf-8")
    elif shape == "quoted_mon":
        w = csv.writer(buf, quoting=csv.QUOTE_ALL, lineterminator="\n")
        w.writerow(["Date", "Description", "Amount"])
        for d, s, c in rows:
            amt = f"-${-c / 100:,.2f}" if c < 0 else f"${c / 100:,.2f}"
            w.writerow([d.strftime("%b %d, %Y"), s, amt])
        data = buf.getvalue().encode("utf-8")
    elif shape == "tab_parens":
        w = csv.writer(buf, delimiter="\t", lineterminator="\n")
        w.writerow(["Trans. Date", "Description", "Amount"])
        for d, s, c in rows:
            amt = f"${-c / 100:,.2f}" if c <= 0 else f"(${c / 100:,.2f})"
            w.writerow([d.strftime("%m/%d/%y"), s, amt])
        data = buf.getvalue().encode("utf-8")
    elif shape == "cp1252":
        w = csv.writer(buf, lineterminator="\r\n")
        w.writerow(["Date", "Payee", "Withdrawals", "Deposits", "Balance"])
        bal = 310000
        for d, s, c in rows:
            bal += c
            w.writerow([d.strftime("%m/%d/%Y"), s, money(-c) if c <= 0 else "", money(c) if c > 0 else "", money(bal)])
        data = buf.getvalue().encode("cp1252")
    else:
        raise ValueError(shape)
    with open(path, "wb") as f:
        f.write(data)


ACCENTED = ["CAFÉ LUMIÈRE PASADENA", "CRÊPERIE SAINT-GERMAIN", "PÂTISSERIE BELLE ÉTOILE", "JALAPEÑO GRILL #{n}"]


def main():
    os.makedirs(OUT, exist_ok=True)
    key = {"generated_by": "eval/stageb/make_statements.py", "seed": SEED, "scored_flags": ["price_rise", "trial", "duplicate", "cancelled", "renews_soon", "probably_yearly"], "files": []}
    for i, spec in enumerate(FILES, 1):
        rng = random.Random(SEED * 100 + i)
        rows, planted, traps, start, end = gen_file(i, spec, rng)
        if spec["shape"] == "cp1252":
            extra = []
            for k in range(12):
                d = start + timedelta(days=rng.randrange((end - start).days))
                extra.append((d, rng.choice(ACCENTED).format(n=rng.randint(100, 999)), -rng.randint(900, 6500)))
            rows = sorted(rows + extra, key=lambda r: (r[0], r[1]))
        name = f"s{i:02d}_{spec['shape']}.csv"
        write(spec["shape"], rows, os.path.join(OUT, name), rng)
        key["files"].append(dict(file=name, shape=spec["shape"], shape_notes=SHAPES[spec["shape"]], encoding="windows-1252" if spec["shape"] == "cp1252" else ("utf-8-sig" if spec["shape"] == "chinese_bom" else "utf-8"),
                                 start=ds(start), end=ds(end), months=spec["months"], rows=len(rows), planted=planted, traps=traps))
        print(name, len(rows), "rows", len(planted), "planted")
    with open(os.path.join(OUT, "key.json"), "w", encoding="utf8") as f:
        json.dump(key, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
