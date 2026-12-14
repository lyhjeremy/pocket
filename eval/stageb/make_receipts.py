"""Renders the 40 stage B receipt images and their answer key.

Every receipt is invented. Merchants are made-up names. Totals are computed here from the lines, so
the key always matches what is printed. Half the images (by alternation) are rendered clean, the other
half are degraded to look like a phone photo of a thermal receipt (tilt, blur, uneven light, fading,
speckle, JPEG artifacts). OCR is done afterwards by eval/stageb/ocr_receipts.ts with the app's own
PaddleOCR models, and eval/stageb/make_receipts.py --assemble writes receipts.jsonl.

Usage:
  python3 eval/stageb/make_receipts.py            # render images and receipts-img/truth.json
  npx tsx eval/stageb/ocr_receipts.ts             # OCR every image
  python3 eval/stageb/make_receipts.py --assemble # write receipts.jsonl
"""
import io
import json
import math
import os
import random
import sys
from decimal import Decimal, ROUND_HALF_UP, ROUND_FLOOR

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
IMG = os.path.join(HERE, "receipts-img")
FONTS = {
    "zh": ("/System/Library/Fonts/STHeiti Medium.ttc", 0),
    "jp": ("/System/Library/Fonts/Hiragino Sans GB.ttc", 0),
    "kr": ("/System/Library/Fonts/AppleSDGothicNeo.ttc", 0),
    "th": ("/System/Library/Fonts/Supplemental/Arial Unicode.ttf", 0),
    "latin": ("/System/Library/Fonts/Supplemental/Courier New.ttf", 0),
}

D = Decimal


def q2(x):
    return D(x).quantize(D("0.01"), rounding=ROUND_HALF_UP)


def q0(x):
    return D(x).quantize(D("1"), rounding=ROUND_HALF_UP)


def m2(x):
    """1234.5 -> '1,234.50'"""
    return f"{q2(x):,.2f}"


def m0(x):
    return f"{int(q0(x)):,}"


def eur(x):
    """French style: 1234.5 -> '1 234,50'"""
    s = f"{q2(x):,.2f}"
    return s.replace(",", " ").replace(".", ",")


# Each receipt: dict with place, currency, merchant (as printed), alts (other acceptable merchant strings),
# date (ISO), font, lines (list of str or (left, right) or ("C", text) for centered), total (Decimal).
R = []


def add(place, currency, merchant, alts, date, font, lines, total):
    R.append(dict(place=place, currency=currency, merchant=merchant, alts=alts, date=date, font=font, lines=lines, total=total))


def items_sum(items):
    return sum((D(str(q)) * D(str(p)) for _, q, p in items), D(0))


# ---------------- Hong Kong (HKD, Traditional Chinese) ----------------
it = [("凍檸茶", 2, "18"), ("餐蛋麵", 1, "38"), ("西多士", 1, "32"), ("火腿通粉", 1, "36")]
s = items_sum(it)
add("Hong Kong", "HKD", "金滿樓茶餐廳", ["金滿樓", "Kam Moon Lau"], "2026-11-18", "zh",
    [("C", "金滿樓茶餐廳"), ("C", "九龍深水埗福華街 212 號"), ("C", "電話 2555 0143"), "枱號 7    人數 2", "-" * 24]
    + [(f"{n} x{q}", f"${m2(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("總數", f"${m2(s)}"), ("現金", "$200.00"), ("找續", f"${m2(D(200) - s)}"), "2026-11-18 08:42", ("C", "多謝惠顧")], s)

it = [("蝦餃皇", 2, "52"), ("燒賣皇", 2, "48"), ("叉燒包", 1, "36"), ("豉汁蒸鳳爪", 1, "38"), ("腸粉", 1, "42"), ("茶位 每位", 4, "15")]
s = items_sum(it)
svc = q2(s * D("0.10"))
add("Hong Kong", "HKD", "海逸軒酒家", ["海逸軒"], "2026-11-19", "zh",
    [("C", "海逸軒酒家"), ("C", "銅鑼灣軒尼詩道 488 號 3 樓"), "枱號 21   人數 4", "日期 19/11/2026  時間 12:58", "-" * 24]
    + [(f"{n} x{q}", f"{m2(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("小計", m2(s)), ("加一服務費", m2(svc)), ("總計 HKD", m2(s + svc)), "VISA ****4417", ("簽賬金額", f"HK${m2(s + svc)}"), ("C", "謝謝光臨 歡迎再來")], s + svc)

it = [("蛋撻", 6, "9.5"), ("菠蘿包", 4, "8"), ("老婆餅", 2, "12")]
s = items_sum(it)
add("Hong Kong", "HKD", "好日子餅家", ["好日子"], "2026-11-20", "zh",
    [("C", "好日子餅家"), ("C", "旺角花園街 63 號地下"), "-" * 24]
    + [(f"{n} {q}件", f"{m2(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("合計", m2(s)), ("八達通付款", m2(s)), ("八達通餘額", "152.30"), "交易時間 2026/11/20 16:07", "機號 03 收據 004812"], s)

it = [("椒鹽瀨尿蝦", 1, "328"), ("清蒸東星斑", 1, "596"), ("蒜蓉蒸扇貝 4隻", 1, "176"), ("揚州炒飯", 1, "98"), ("白飯", 2, "12"), ("啤酒", 3, "38")]
s = items_sum(it)
svc = q2(s * D("0.10"))
add("Hong Kong", "HKD", "西貢海景海鮮酒家", ["西貢海景", "海景海鮮"], "2026-11-21", "zh",
    [("C", "西貢海景海鮮酒家"), ("C", "西貢海旁街 18 號"), "單號 S-20981   4位", "-" * 24]
    + [(f"{n}" + (f" x{q}" if q > 1 else ""), m2(D(q) * D(p))) for n, q, p in it]
    + ["-" * 24, ("小計", m2(s)), ("服務費 10%", m2(svc)), ("總數", f"HK${m2(s + svc)}"), ("MASTER ****8820", m2(s + svc)), "21-11-2026 20:31", ("C", "多謝光臨")], s + svc)

it = [("楊枝甘露", 2, "42"), ("芒果班戟", 1, "36"), ("雙皮奶", 1, "34")]
s = items_sum(it)
add("Hong Kong", "HKD", "甜蜜蜜糖水舖", ["甜蜜蜜"], "2026-11-22", "zh",
    [("C", "甜蜜蜜糖水舖"), ("C", "佐敦廟街 99 號"), "-" * 24]
    + [(f"{n} x{q}", f"${m2(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("總計", f"${m2(s)}"), ("收現金", "$500.00"), ("找贖", f"${m2(D(500) - s)}"), "2026年11月22日 22:15"], s)

# ---------------- Mainland China (CNY, Simplified Chinese) ----------------
it = [("红烧肉", 1, "88"), ("油爆虾", 1, "128"), ("腌笃鲜", 1, "98"), ("葱油拌面", 2, "22"), ("米饭", 3, "3")]
s = items_sum(it)
disc = D(20)
add("Shanghai", "CNY", "老弄堂本帮菜", ["老弄堂"], "2026-10-09", "zh",
    [("C", "老弄堂本帮菜"), ("C", "上海市黄浦区复兴中路 1288 号"), "桌号 A6  人数 3", "单号 20261009-0315", "-" * 24]
    + [(f"{n} x{q}", f"¥{m2(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("合计", f"¥{m2(s)}"), ("满减优惠", f"-¥{m2(disc)}"), ("实收", f"¥{m2(s - disc)}"), "微信支付", "2026-10-09 18:47", ("C", "谢谢惠顾")], s - disc)

it = [("农夫山泉 550ml", 4, "2.5"), ("饭团 金枪鱼", 2, "7.9"), ("酸奶", 1, "6.8"), ("口香糖", 1, "12.5")]
s = items_sum(it)
add("Shanghai", "CNY", "全佳便利店", ["全佳便利"], "2026-10-10", "zh",
    [("C", "全佳便利店"), ("C", "南京西路店 门店 0217"), "收银员 03  流水号 18842", "-" * 24]
    + [(f"{n} {q}", f"{m2(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, (f"件数 {sum(q for _, q, _ in it)}", ""), ("应付", m2(s)), ("支付宝", m2(s)), "2026/10/10 09:12:44", ("C", "欢迎再次光临")], s)

it = [("茶位费 每位", 4, "15"), ("凤凰单丛 一壶", 1, "168"), ("桂花糕", 2, "28"), ("瓜子", 1, "18")]
s = items_sum(it)
svc = q2(s * D("0.10"))
add("Shanghai", "CNY", "静心茶室", ["静心"], "2026-10-11", "zh",
    [("C", "静心茶室"), ("C", "豫园老街 27 号二楼"), "包间 3   4位", "-" * 24]
    + [(f"{n} x{q}", f"{m2(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("小计", m2(s)), ("服务费 10%", m2(svc)), ("合计", f"¥{m2(s + svc)}"), "银联卡 6222****5521", "2026-10-11 15:20"], s + svc)

it = [("鸳鸯锅底", 1, "68"), ("肥牛卷", 2, "58"), ("毛肚", 1, "48"), ("虾滑", 1, "42"), ("宽粉", 2, "12"), ("酸梅汤 扎", 1, "28")]
s = items_sum(it)
disc = q2(s * D("0.12"))
add("Shanghai", "CNY", "蜀香里火锅", ["蜀香里"], "2026-10-12", "zh",
    [("C", "蜀香里火锅"), ("C", "徐汇区漕溪北路 398 号"), "台号 15   就餐人数 4", "-" * 24]
    + [(f"{n} x{q}", f"{m2(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("消费合计", m2(s)), ("会员88折", f"-{m2(disc)}"), ("实付金额", m2(s - disc)), "支付方式 微信", "2026年10月12日 20:05"], s - disc)

it = [("拿铁 大杯", 2, "32")]
s = items_sum(it)
add("Shanghai", "CNY", "梧桐咖啡", ["梧桐"], "2026-10-13", "zh",
    [("C", "梧桐咖啡"), ("C", "武康路 105 号"), "-" * 24]
    + [(f"{n} x{q}", f"¥{m2(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("合计", f"¥{m2(s)}"), ("现金", "¥100.00"), ("找零", f"¥{m2(D(100) - s)}"), "2026-10-13 10:31"], s)

# ---------------- Taiwan (TWD, Traditional Chinese) ----------------
it = [("御飯糰 鮪魚", 2, "35"), ("茶裏王 綠茶", 2, "25"), ("茶葉蛋", 3, "13"), ("關東煮", 1, "65")]
s = items_sum(it)
add("Taipei", "TWD", "小日子便利商店", ["小日子便利", "小日子"], "2026-11-20", "zh",
    [("C", "電子發票證明聯"), ("C", "115年11-12月"), ("C", "AB-55018273"), "2026-11-20 07:58:12", "隨機碼 4821   總計 " + str(int(s)), "賣方 55501234", "-" * 24, ("C", "小日子便利商店 中山店"), ("C", "台北市中山區南京東路一段 52 號")]
    + [(f"{n} x{q}", f"{int(D(q) * D(p))}TX") for n, q, p in it]
    + ["-" * 24, ("總計", f"${int(s)}"), ("現金", "$500"), ("找零", f"${int(D(500) - s)}")], s)

it = [("紅燒牛肉麵", 2, "260"), ("清燉牛肉麵", 1, "280"), ("燙青菜", 2, "60"), ("滷味拼盤", 1, "150")]
s = items_sum(it)
add("Taipei", "TWD", "老張牛肉麵", ["老張"], "2026-11-21", "zh",
    [("C", "老張牛肉麵"), ("C", "台北市大安區永康街 18 號"), "收據", "-" * 24]
    + [(f"{n} x{q}", f"{int(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("合計", f"NT${int(s):,}"), "115/11/21 12:40", ("C", "謝謝光臨")], s)

it = [("珍珠奶茶 大", 4, "65"), ("芋頭鮮奶 中", 1, "75"), ("加珍珠", 1, "10")]
s = items_sum(it)
add("Taipei", "TWD", "青田茶舍", ["青田"], "2026-11-22", "zh",
    [("C", "青田茶舍 士林店"), "單號 0388", "-" * 24]
    + [(f"{n} x{q}", f"{int(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("小計", f"{int(s)}"), ("悠遊卡", f"{int(s)}"), ("卡片餘額", "212"), "2026/11/22 21:03"], s)

it = [("三杯雞", 1, "380"), ("蒼蠅頭", 1, "260"), ("炒水蓮", 1, "220"), ("鳳梨蝦球", 1, "420"), ("白飯", 4, "20"), ("台灣啤酒", 2, "90")]
s = items_sum(it)
svc = q0(s * D("0.10"))
add("Taipei", "TWD", "鹿鳴小館", ["鹿鳴"], "2026-11-23", "zh",
    [("C", "鹿鳴小館"), ("C", "信義區松壽路 66 號 2F"), "桌號 12   4人", "-" * 24]
    + [(f"{n}" + (f" x{q}" if q > 1 else ""), f"{int(D(q) * D(p)):,}") for n, q, p in it]
    + ["-" * 24, ("小計", f"{int(s):,}"), ("服務費10%", f"{int(svc)}"), ("應收", f"NT${int(s + svc):,}"), ("信用卡 VISA", f"{int(s + svc):,}"), "2026-11-23 19:52"], s + svc)

it = [("面膜 10入", 2, "299"), ("防曬乳 50ml", 1, "450"), ("喉糖", 3, "45")]
s = items_sum(it)
disc = D(100)
add("Taipei", "TWD", "日日藥妝", ["日日"], "2026-11-24", "zh",
    [("C", "日日藥妝 西門店"), ("C", "電子發票證明聯"), ("C", "115年11-12月"), ("C", "CK-55094417"), "2026-11-24 15:16:40", "-" * 24]
    + [(f"{n} x{q}", f"{int(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("小計", f"{int(s):,}"), ("滿千折百", f"-{int(disc)}"), ("總計", f"{int(s - disc):,}"), ("信用卡", f"{int(s - disc):,}")], s - disc)

# ---------------- Japan (JPY) ----------------
def jp_tax_incl(total, rate):
    return int((D(total) * D(rate) / (D(100) + D(rate))).to_integral_value(rounding=ROUND_FLOOR))


it = [("醤油ラーメン", 3, "980"), ("味玉", 2, "150"), ("餃子", 1, "450"), ("瓶ビール", 1, "650")]
s = items_sum(it)
add("Tokyo", "JPY", "麺屋 青空 新宿店", ["麺屋青空", "青空"], "2026-11-03", "jp",
    [("C", "麺屋 青空 新宿店"), ("C", "東京都新宿区西新宿 1-5-12"), ("C", "TEL 03-5550-0161"), "-" * 24]
    + [(f"{n} x{q}", f"¥{int(D(q) * D(p)):,}") for n, q, p in it]
    + ["-" * 24, ("合計", f"¥{int(s):,}"), (f"(内消費税10%", f"¥{jp_tax_incl(s, 10):,})"), ("お預り", "¥10,000"), ("お釣り", f"¥{int(D(10000) - s):,}"), "2026年11月03日(火) 20:14"], s)

it = [("上タン塩", 2, "1680"), ("カルビ", 2, "1280"), ("ハラミ", 1, "1380"), ("ライス", 3, "300"), ("ウーロン茶", 3, "380")]
s = items_sum(it)
tax = q0(s * D("0.10"))
add("Tokyo", "JPY", "炭火焼肉 大吉", ["大吉"], "2026-11-04", "jp",
    [("C", "炭火焼肉 大吉"), ("C", "渋谷区道玄坂 2-9-3"), "卓番 8   3名", "-" * 24]
    + [(f"{n} x{q}", f"{int(D(q) * D(p)):,}") for n, q, p in it]
    + ["-" * 24, ("小計", f"¥{int(s):,}"), ("消費税(10%)", f"¥{int(tax):,}"), ("合計", f"¥{int(s + tax):,}"), ("クレジット", f"¥{int(s + tax):,}"), "VISA ************3307", "2026/11/04 21:38"], s + tax)

it = [("ブレンドコーヒー", 2, "550"), ("ナポリタン", 1, "980"), ("プリン", 1, "480")]
s = items_sum(it)
add("Tokyo", "JPY", "喫茶 月光", ["月光"], "2026-11-05", "jp",
    [("C", "喫茶 月光"), ("C", "台東区浅草 1-30-8"), "-" * 24]
    + [(f"{n} x{q}", f"¥{int(D(q) * D(p)):,}") for n, q, p in it]
    + ["-" * 24, ("合計", f"¥{int(s):,}"), ("(税込", ")"), ("内消費税", f"¥{jp_tax_incl(s, 10)}"), ("交通系IC", f"¥{int(s):,}"), "2026年11月5日 15:02"], s)

it = [("おまかせ握り", 2, "3800"), ("穴子", 2, "600"), ("赤だし", 2, "300"), ("日本酒 一合", 2, "900")]
s = items_sum(it)
tax = q0(s * D("0.10"))
add("Tokyo", "JPY", "寿司処 浜", ["寿司処浜", "浜"], "2026-11-06", "jp",
    [("C", "領収書"), ("C", "寿司処 浜"), ("C", "中央区築地 4-11-2"), "-" * 24]
    + [(f"{n} x{q}", f"{int(D(q) * D(p)):,}") for n, q, p in it]
    + ["-" * 24, ("小計", f"{int(s):,}"), ("消費税 10%", f"{int(tax):,}"), ("合計", f"¥{int(s + tax):,}"), ("お預り", "¥15,000"), ("お釣り", f"¥{int(D(15000) - s - tax):,}"), "2026.11.06 19:45"], s + tax)

# Pharmacy with mixed 8% (food) and 10% rates, tax inclusive.
it10 = [("目薬", 1, "1078"), ("湿布 7枚", 1, "858")]
it8 = [("のど飴", 2, "324"), ("緑茶 500ml", 2, "151")]
s10 = items_sum(it10)
s8 = items_sum(it8)
s = s10 + s8
add("Tokyo", "JPY", "さくら薬局 上野店", ["さくら薬局", "薬局"], "2026-11-07", "jp",
    [("C", "さくら薬局 上野店"), ("C", "TEL 03-5550-0188"), "2026年11月07日 10:21", "-" * 24]
    + [(f"{n}", f"¥{int(D(q) * D(p)):,}") for n, q, p in it10]
    + [(f"{n} x{q} ※", f"¥{int(D(q) * D(p)):,}") for n, q, p in it8]
    + ["-" * 24, ("合計", f"¥{int(s):,}"), ("(10%対象", f"¥{int(s10):,})"), ("(8%対象", f"¥{int(s8):,})"), ("※は軽減税率対象", ""), ("現金", "¥5,000"), ("お釣り", f"¥{int(D(5000) - s):,}")], s)

# ---------------- Korea (KRW) ----------------
it = [("한우 등심", 2, "39000"), ("돼지갈비", 2, "18000"), ("공기밥", 3, "1000"), ("된장찌개", 1, "7000"), ("소주", 2, "5000")]
s = items_sum(it)
add("Seoul", "KRW", "BUSAN JIB", ["부산집", "Busan Jib"], "2026-10-21", "kr",
    [("C", "BUSAN JIB"), ("C", "부산집"), ("C", "서울 마포구 연남로 23"), "사업자번호 555-01-23456", "-" * 24]
    + [(f"{n} x{q}", f"{m0(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("합계", f"{m0(s)}"), ("부가세 포함", ""), ("신용카드", f"{m0(s)}"), "승인번호 30115528", "2026-10-21 19:42"], s)

it = [("아메리카노", 2, "4500"), ("카페라떼", 1, "5000"), ("크로플", 1, "6500")]
s = items_sum(it)
vat = q0(s / D(11))
add("Seoul", "KRW", "CAFE NOEUL", ["카페 노을", "Cafe Noeul", "Noeul"], "2026-10-22", "kr",
    [("C", "CAFE NOEUL"), ("C", "카페 노을"), ("C", "서울 종로구 삼청로 77"), "-" * 24]
    + [(f"{n} x{q}", f"{m0(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("공급가액", m0(s - vat)), ("부가세", m0(vat)), ("합계", m0(s)), ("카드", m0(s)), "2026.10.22 14:03"], s)

it = [("칼국수", 3, "9000"), ("만두", 1, "8000")]
s = items_sum(it)
add("Seoul", "KRW", "HANBIT KALGUKSU", ["한빛칼국수", "Hanbit Kalguksu", "Hanbit"], "2026-10-23", "kr",
    [("C", "HANBIT KALGUKSU"), ("C", "한빛칼국수"), ("C", "중구 명동8길 14"), "-" * 24]
    + [(f"{n} x{q}", f"{m0(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("합계금액", f"{m0(s)}원"), ("받은금액", "50,000원"), ("거스름돈", f"{m0(D(50000) - s)}원"), "2026/10/23 12:17"], s)

it = [("생수 2L", 2, "1800"), ("삼각김밥", 3, "1500"), ("바나나우유", 2, "1700"), ("컵라면", 2, "1600")]
s = items_sum(it)
add("Seoul", "KRW", "DAILY MART", ["데일리마트", "Daily Mart"], "2026-10-24", "kr",
    [("C", "DAILY MART"), ("C", "데일리마트"), ("C", "홍대입구역점"), "POS 02  No.0461", "-" * 24]
    + [(f"{n} x{q}", f"{m0(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("총 구매액", m0(s)), ("결제금액", m0(s)), ("T-money", m0(s)), "2026-10-24 23:51"], s)

it = [("후라이드 치킨", 1, "21000"), ("양념 치킨", 1, "22000"), ("치즈볼", 1, "6000"), ("생맥주 500cc", 4, "4500")]
s = items_sum(it)
add("Seoul", "KRW", "GOLDEN CHICKEN", ["골든치킨", "Golden Chicken"], "2026-10-25", "kr",
    [("C", "GOLDEN CHICKEN"), ("C", "골든치킨"), ("C", "강남구 테헤란로 8길 5"), "테이블 6", "-" * 24]
    + [(f"{n} x{q}", f"{m0(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("합계", m0(s)), ("할인", "0"), ("청구금액", m0(s)), ("카드 VISA", m0(s)), "2026-10-25 21:09"], s)

# ---------------- Thailand (THB) ----------------
it = [("Tom Yum Goong", 1, "280"), ("Pad Thai", 2, "160"), ("Green Curry", 1, "220"), ("Sticky Rice", 2, "40"), ("Singha", 3, "120")]
s = items_sum(it)
svc = q2(s * D("0.10"))
vat = q2((s + svc) * D("0.07"))
add("Bangkok", "THB", "BAAN SUAN THAI KITCHEN", ["Baan Suan", "บ้านสวน"], "2026-11-21", "th",
    [("C", "BAAN SUAN THAI KITCHEN"), ("C", "บ้านสวน ครัวไทย"), ("C", "Sukhumvit Soi 31, Bangkok"), "TAX ID 0105555012345", "Table 9   Pax 4", "-" * 24]
    + [(f"{n} x{q}", m2(D(q) * D(p))) for n, q, p in it]
    + ["-" * 24, ("Subtotal", m2(s)), ("Service 10%", m2(svc)), ("VAT 7%", m2(vat)), ("TOTAL", m2(s + svc + vat)), ("CASH", "2,000.00"), ("CHANGE", m2(D(2000) - s - svc - vat)), "21/11/2569 20:15"], s + svc + vat)

it = [("Thai Massage 60 min", 2, "400"), ("Foot Massage 30 min", 2, "250")]
s = items_sum(it)
add("Bangkok", "THB", "RIVERSIDE MASSAGE", ["Riverside Massage", "ริเวอร์ไซด์"], "2026-11-22", "th",
    [("C", "RIVERSIDE MASSAGE"), ("C", "นวดแผนไทย ริเวอร์ไซด์"), "Charoen Krung Rd.", "-" * 24]
    + [(f"{n} x{q}", m2(D(q) * D(p))) for n, q, p in it]
    + ["-" * 24, ("TOTAL", f"THB {m2(s)}"), ("PAID CASH", m2(s)), "Date 22/11/2026 17:40", ("C", "ขอบคุณค่ะ Thank you")], s)

it = [("ก๋วยเตี๋ยวเรือ", 4, "60"), ("ลูกชิ้นทอด", 1, "50"), ("ชาไทยเย็น", 4, "35")]
s = items_sum(it)
add("Bangkok", "THB", "SIAM NOODLE HOUSE", ["Siam Noodle", "สยาม"], "2026-11-23", "th",
    [("C", "SIAM NOODLE HOUSE"), ("C", "ร้านก๋วยเตี๋ยวสยาม"), "-" * 24]
    + [(f"{n} x{q}", f"{int(D(q) * D(p))}") for n, q, p in it]
    + ["-" * 24, ("รวม TOTAL", f"{int(s)}"), ("รับเงิน", "1,000"), ("เงินทอน", f"{int(D(1000) - s)}"), "23/11/2569 12:05"], s)

it = [("Iced Americano", 2, "95"), ("Coconut Cake", 1, "145"), ("Mango Smoothie", 2, "120")]
s = items_sum(it)
vat = q2(s * D(7) / D(107))
add("Bangkok", "THB", "CHAO PHRAYA CAFE", ["Chao Phraya Cafe"], "2026-11-24", "th",
    [("C", "CHAO PHRAYA CAFE"), ("C", "Tha Tien Pier"), "RECEIPT/TAX INVOICE (ABB)", "-" * 24]
    + [(f"{n} x{q}", m2(D(q) * D(p))) for n, q, p in it]
    + ["-" * 24, ("TOTAL (VAT incl.)", m2(s)), ("VATABLE", m2(s - vat)), ("VAT 7%", m2(vat)), ("PromptPay QR", m2(s)), "24-11-2026 10:48"], s)

it = [("Drinking Water 1.5L", 4, "14"), ("Sunscreen SPF50", 1, "289"), ("Dried Mango", 2, "99"), ("Mosquito Spray", 1, "129")]
s = items_sum(it)
add("Bangkok", "THB", "LUMPINI MART", ["Lumpini Mart", "ลุมพินี"], "2026-11-25", "th",
    [("C", "LUMPINI MART"), ("C", "ลุมพินี มาร์ท สาขา 015"), "POS 3  RCPT 0099821", "-" * 24]
    + [(f"{n} x{q}", m2(D(q) * D(p))) for n, q, p in it]
    + ["-" * 24, (f"{sum(q for _, q, _ in it)} ITEMS", ""), ("TOTAL", m2(s)), ("VISA", m2(s)), "**** **** **** 2290", "25/11/2026 19:31"], s)

# ---------------- United States (USD, New York) ----------------
it = [("2 Eggs Any Style", 2, "11.95"), ("Pancake Stack", 1, "12.50"), ("Coffee", 3, "3.25"), ("OJ Large", 1, "5.50")]
s = items_sum(it)
tax = q2(s * D("0.08875"))
tip = D("9.00")
add("New York", "USD", "MORNINGSIDE DINER", ["Morningside Diner"], "2026-12-05", "latin",
    [("C", "MORNINGSIDE DINER"), ("C", "2871 Broadway, New York NY"), ("C", "(212) 555-0172"), "Server: T   Table 14   Guests 3", "-" * 30]
    + [(f"{q} {n}", m2(D(q) * D(p))) for n, q, p in it]
    + ["-" * 30, ("Subtotal", m2(s)), ("Sales Tax", m2(tax)), ("Total", m2(s + tax)), "VISA XXXXXXXXXXXX6614", "AUTH 05519C", ("Tip", m2(tip)), ("TOTAL", m2(s + tax + tip)), "12/05/2026 10:22 AM", ("C", "CUSTOMER COPY")], s + tax + tip)

it = [("Turkey Club", 1, "11.50"), ("Bagel w/ Cream Cheese", 1, "3.75"), ("Iced Coffee", 1, "3.95")]
s = items_sum(it)
tax = q2(s * D("0.08875"))
tot = s + tax
add("New York", "USD", "HUDSON CORNER DELI", ["Hudson Corner Deli", "Hudson Corner"], "2026-12-06", "latin",
    [("C", "HUDSON CORNER DELI"), ("C", "411 Hudson St"), "-" * 30]
    + [(n, m2(D(q) * D(p))) for n, q, p in it]
    + ["-" * 30, ("SUBTOTAL", m2(s)), ("TAX 8.875%", m2(tax)), ("TOTAL", m2(tot)), ("CASH", "40.00"), ("CHANGE", m2(D(40) - tot)), "12/06/26 1:14 PM  #0047"], tot)

it = [("Large Cheese Pie", 1, "24.00"), ("Large Pepperoni Pie", 1, "28.00"), ("Garlic Knots (6)", 1, "6.50"), ("2L Soda", 1, "3.99")]
s = items_sum(it)
tax = q2(s * D("0.08875"))
add("New York", "USD", "ELM & PINE PIZZA", ["Elm & Pine Pizza", "Elm and Pine"], "2026-12-07", "latin",
    [("C", "ELM & PINE PIZZA"), ("C", "88 Elm Pl, Brooklyn NY"), "ORDER #213  PICKUP", "-" * 30]
    + [(n, m2(D(q) * D(p))) for n, q, p in it]
    + ["-" * 30, ("Subtotal", m2(s)), ("Tax", m2(tax)), ("Total", m2(s + tax)), ("MC Contactless", m2(s + tax)), "Dec 7, 2026 7:48 PM"], s + tax)

it_t = [("Sunscreen SPF 50", 1, "12.99"), ("Phone Charger", 1, "19.99")]
it_n = [("Ibuprofen 100ct", 1, "9.49"), ("Bottled Water 2pk", 1, "2.58")]
st = items_sum(it_t)
sn = items_sum(it_n)
tax = q2(st * D("0.08875"))
tot = st + sn + tax
add("New York", "USD", "GREENLEAF PHARMACY", ["Greenleaf Pharmacy", "Greenleaf"], "2026-12-08", "latin",
    [("C", "GREENLEAF PHARMACY #0312"), ("C", "1450 3rd Ave New York NY"), "-" * 30]
    + [(f"{n} T", m2(D(q) * D(p))) for n, q, p in it_t]
    + [(n, m2(D(q) * D(p))) for n, q, p in it_n]
    + ["-" * 30, ("SUBTOTAL", m2(st + sn)), ("T = TAXABLE  TAX", m2(tax)), ("TOTAL", m2(tot)), ("VISA DEBIT", m2(tot)), "************3381", "12/08/2026 18:02", "REWARDS: YOU SAVED 0.00"], tot)

it = [("Dozen Oysters", 1, "42.00"), ("Clam Chowder", 2, "11.00"), ("Lobster Roll", 1, "34.00"), ("Glass Muscadet", 2, "14.00")]
s = items_sum(it)
tax = q2(s * D("0.08875"))
tot = s + tax
tips = [(18, q2(s * D("0.18"))), (20, q2(s * D("0.20"))), (22, q2(s * D("0.22")))]
add("New York", "USD", "PIER 9 OYSTER BAR", ["Pier 9 Oyster Bar", "Pier 9"], "2026-12-09", "latin",
    [("C", "PIER 9 OYSTER BAR"), ("C", "Pier 9, South St, New York"), "Check 5521   Table 3   Guests 2", "-" * 30]
    + [(f"{q} {n}", m2(D(q) * D(p))) for n, q, p in it]
    + ["-" * 30, ("Subtotal", m2(s)), ("Tax", m2(tax)), ("Amount Due", m2(tot)), "Suggested gratuity:"]
    + [(f"  {p}% = {m2(t)}", f"Total {m2(tot + t)}") for p, t in tips]
    + ["12/09/2026 8:57 PM", ("C", "Thank you!")], tot)

# ---------------- France (EUR, Paris) ----------------
it = [("Café crème", 2, "4.20"), ("Croissant", 2, "1.90"), ("Jus d'orange pressé", 1, "6.50")]
s = items_sum(it)
vat = q2(s * D(10) / D(110))
add("Paris", "EUR", "CAFÉ DES TILLEULS", ["Café des Tilleuls", "Cafe des Tilleuls", "Tilleuls"], "2026-11-12", "latin",
    [("C", "CAFÉ DES TILLEULS"), ("C", "14 rue des Martyrs 75009 Paris"), "Table 4   Couverts 2", "-" * 30]
    + [(f"{q} {n}", eur(D(q) * D(p))) for n, q, p in it]
    + ["-" * 30, ("TOTAL TTC", f"{eur(s)} EUR"), ("dont TVA 10%", eur(vat)), ("ESPECES", "50,00"), ("RENDU", eur(D(50) - s)), "12/11/2026 09:14", ("C", "Merci de votre visite")], s)

it = [("Baguette tradition", 2, "1.30"), ("Pain au chocolat", 4, "1.50"), ("Tarte aux fraises", 1, "4.80")]
s = items_sum(it)
add("Paris", "EUR", "BOULANGERIE DU CANAL", ["Boulangerie du Canal"], "2026-11-13", "latin",
    [("C", "BOULANGERIE DU CANAL"), ("C", "52 quai de Valmy 75010 Paris"), "-" * 30]
    + [(f"{q} x {n}", eur(D(q) * D(p))) for n, q, p in it]
    + ["-" * 30, ("TOTAL", f"{eur(s)} €"), ("CB SANS CONTACT", eur(s)), "13/11/26 07:52"], s)

it = [("Menu du jour", 2, "21.50"), ("Steak frites", 1, "24.00"), ("Carafe de vin rouge 50cl", 1, "16.00"), ("Café", 3, "2.80")]
s = items_sum(it)
vat10 = q2(s * D(10) / D(110))
add("Paris", "EUR", "BRASSERIE LE QUAI", ["Brasserie Le Quai", "Le Quai"], "2026-11-14", "latin",
    [("C", "BRASSERIE LE QUAI"), ("C", "3 quai Saint-Michel 75005 Paris"), "Table 11   Couverts 3   Serveur: Luc", "-" * 30]
    + [(f"{q} {n}", eur(D(q) * D(p))) for n, q, p in it]
    + ["-" * 30, ("TOTAL TTC", eur(s)), ("TVA 10% incluse", eur(vat10)), ("Service compris", ""), ("CB VISA", eur(s)), "14/11/2026 20:41", "TICKET 0412"], s)

it = [("Doliprane 1000mg", 2, "2.18"), ("Pansements", 1, "4.95"), ("Crème solaire", 1, "16.90")]
s = items_sum(it)
add("Paris", "EUR", "PHARMACIE DU MARCHÉ", ["Pharmacie du Marché", "Pharmacie du Marche"], "2026-11-15", "latin",
    [("C", "PHARMACIE DU MARCHÉ"), ("C", "8 rue Cler 75007 Paris"), "-" * 30]
    + [(f"{q} {n}", eur(D(q) * D(p))) for n, q, p in it]
    + ["-" * 30, ("Total TTC", eur(s)), ("CB", eur(s)), "**** **** **** 7710", "15/11/2026 11:26"], s)

it = [("Eau minérale 1,5L", 3, "0.89"), ("Fromage comté 200g", 1, "5.40"), ("Vin Côtes du Rhône", 1, "8.95"), ("Chips", 2, "1.75"), ("Sac", 1, "0.10")]
s = items_sum(it)
add("Paris", "EUR", "SUPERETTE DU MARCHÉ", ["Superette du Marché", "Superette du Marche"], "2026-11-16", "latin",
    [("C", "SUPERETTE DU MARCHÉ"), ("C", "120 rue Oberkampf 75011"), "Caisse 2  Ticket 7781", "-" * 30]
    + [(f"{q} {n}", eur(D(q) * D(p))) for n, q, p in it]
    + ["-" * 30, (f"{sum(q for _, q, _ in it)} ARTICLES", ""), ("A PAYER", eur(s)), ("ESPECES", "30,00"), ("RENDU", eur(D(30) - s)), "16.11.2026 18:22"], s)


ORDER = ["Hong Kong", "Shanghai", "Taipei", "Tokyo", "Seoul", "Bangkok", "New York", "Paris"]


def render(rc, degrade, rng):
    path, idx = FONTS[rc["font"]]
    size = 26
    font = ImageFont.truetype(path, size, index=idx)
    small = ImageFont.truetype(path, size, index=idx)
    W = 620
    lh = 40
    H = 50 + lh * len(rc["lines"]) + 40
    im = Image.new("L", (W, H), 247)
    d = ImageDraw.Draw(im)
    y = 30
    for ln in rc["lines"]:
        if isinstance(ln, tuple) and ln[0] == "C":
            w = d.textlength(ln[1], font=font)
            d.text(((W - w) / 2, y), ln[1], font=font, fill=25)
        elif isinstance(ln, tuple):
            d.text((28, y), ln[0], font=font, fill=25)
            if ln[1]:
                w = d.textlength(ln[1], font=small)
                d.text((W - 28 - w, y), ln[1], font=small, fill=25)
        else:
            d.text((28, y), ln, font=font, fill=25)
        y += lh
    if not degrade:
        return im.convert("RGB")
    # Thermal fade: lower contrast unevenly along the paper.
    px = im.load()
    fade = rng.uniform(0.65, 0.85)
    for yy in range(H):
        f = fade + (1 - fade) * (0.5 + 0.5 * math.sin(yy / H * math.pi * rng.uniform(0.8, 1.6)))
        for xx in range(W):
            v = px[xx, yy]
            px[xx, yy] = int(247 - (247 - v) * f)
    # Paper on a darker table, tilted.
    angle = rng.uniform(-4, 4)
    im = im.rotate(angle, expand=True, fillcolor=120, resample=Image.BICUBIC)
    # Uneven light: a gradient from one corner.
    g = Image.linear_gradient("L").resize(im.size).rotate(rng.choice([0, 90, 180, 270]))
    im = Image.blend(im, Image.composite(im, Image.new("L", im.size, 140), g.point(lambda v: 255 - v // 3)), 0.6)
    im = im.filter(ImageFilter.GaussianBlur(rng.uniform(0.6, 1.0)))
    sc = rng.uniform(0.8, 0.9)
    im = im.resize((int(im.width * sc), int(im.height * sc)), Image.BILINEAR)
    px = im.load()
    for _ in range(im.width * im.height // 70):
        a, b = rng.randrange(im.width), rng.randrange(im.height)
        px[a, b] = rng.randint(80, 230)
    buf = io.BytesIO()
    im.convert("RGB").save(buf, "JPEG", quality=rng.randint(45, 65))
    return Image.open(io.BytesIO(buf.getvalue())).convert("RGB")


def main():
    os.makedirs(IMG, exist_ok=True)
    rng = random.Random(20261214)
    by_place = {p: [r for r in R if r["place"] == p] for p in ORDER}
    assert all(len(v) == 5 for v in by_place.values()), {k: len(v) for k, v in by_place.items()}
    truth = []
    n = 0
    for p in ORDER:
        for rc in by_place[p]:
            n += 1
            degrade = n % 2 == 0
            cond = "photo" if degrade else "clean"
            name = f"r{n:02d}_{cond}"
            render(rc, degrade, rng).save(os.path.join(IMG, name + ".png"))
            exp = 0 if rc["currency"] in ("JPY", "KRW") else 2
            total = float(q0(rc["total"])) if exp == 0 else float(q2(rc["total"]))
            if exp == 0:
                total = int(total)
            truth.append(dict(id=n, file=name + ".png", place=rc["place"], condition=cond, merchant=rc["merchant"], merchant_alts=rc["alts"], total=total, currency=rc["currency"], date=rc["date"], printed="\n".join(l if isinstance(l, str) else (l[1] if l[0] == "C" else f"{l[0]}  {l[1]}".rstrip()) for l in rc["lines"])))
    with open(os.path.join(IMG, "truth.json"), "w", encoding="utf8") as f:
        json.dump(truth, f, ensure_ascii=False, indent=1)
    print("rendered", n)


# Simplified forms the OCR model tends to output for Traditional characters on these receipts.
T2S = str.maketrans("軒樓餅貢鮮臨謝滿遠鳴館張麵藥灣熱", "轩楼饼贡鲜临谢满远鸣馆张面药湾热")


def squash(s):
    return "".join(ch for ch in s.lower() if not ch.isspace()).translate(T2S)


def merchant_readable(t, txt):
    hay = squash(txt)
    return any(squash(m) in hay for m in [t["merchant"]] + t["merchant_alts"])


def total_readable(t, txt):
    """The total's digits appear in order with at most separator noise between them."""
    import re
    tot = t["total"]
    s = f"{tot:.2f}" if isinstance(tot, float) else str(tot)
    digits = s.replace(".", "")
    if s.endswith(".00"):
        alt = s[:-3]
    else:
        alt = None
    pats = ["[.,:\\s]?".join(digits)] + (["[.,:\\s]?".join(alt) + "(?![0-9])"] if alt else [])
    return any(re.search("(?<![0-9])" + p, txt) for p in pats)


def date_readable(t, txt):
    import re
    y, m, d = t["date"].split("-")
    yb = str(int(y) + 543)
    roc = str(int(y) - 1911)
    mi, di = str(int(m)), str(int(d))
    sep = "[-/.年月:\\s]?"
    cands = [y + sep + m + sep + d, y + sep + mi + sep + di, d + sep + m + sep + "(" + y + "|" + yb + ")", m + sep + d + sep + y,
             m + sep + d + sep + y[2:], d + sep + m + sep + y[2:], roc + sep + m + sep + d, "Dec " + di + ", " + y]
    return any(re.search("(?<![0-9])" + c, txt) for c in cands)


# Hand checks after reading each OCR text (see README): cases the string tests above get wrong.
OVERRIDE = {}


def assemble():
    truth = json.load(open(os.path.join(IMG, "truth.json"), encoding="utf8"))
    out = []
    for t in truth:
        txt = open(os.path.join(IMG, t["file"].replace(".png", ".txt")), encoding="utf8").read()
        readable = dict(merchant=merchant_readable(t, txt), total=total_readable(t, txt), date=date_readable(t, txt))
        readable.update(OVERRIDE.get(t["id"], {}))
        out.append(dict(id=t["id"], place=t["place"], ocr_text=txt, merchant=t["merchant"], merchant_alts=t["merchant_alts"], total=t["total"], currency=t["currency"], date=t["date"], condition=t["condition"], ocr="paddle", readable=readable, image=f"receipts-img/{t['file']}", printed_text=t["printed"]))
        print(t["id"], t["condition"], readable)
    with open(os.path.join(HERE, "receipts.jsonl"), "w", encoding="utf8") as f:
        for o in out:
            f.write(json.dumps(o, ensure_ascii=False) + "\n")
    print("wrote", len(out))


if __name__ == "__main__":
    assemble() if "--assemble" in sys.argv else main()
