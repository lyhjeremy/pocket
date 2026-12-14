"""Writes data/services.json, the checked service directory used by Subscriptions.

Each row: id, English name, Traditional and Simplified Chinese names, descriptor patterns (regex on merchant keys),
category, yearly_possible, how to cancel (method), and the official page used for the steps.
Run: python3 scripts/make-services.py   (then: node scripts/check-links.mjs)
"""
import json, pathlib

CHECKED = "2026-12-14"

# method: web = cancel on the service's site; apple = through Apple subscriptions; google = Google account;
# amazon = Amazon memberships page; store = may need in person or by mail; bill = a household bill, not a subscription.
S = [
 # id, name, zh_hant, zh_hans, patterns, category, yearly, method, url
 ("netflix","Netflix","Netflix","Netflix",[r"NETFLIX"],"video",False,"web","https://help.netflix.com/en/node/407"),
 ("hulu","Hulu","Hulu","Hulu",[r"\bHULU\b",r"^HLU\*"],"video",True,"web","https://help.hulu.com/article/hulu-cancel-subscription"),
 ("disney_plus","Disney+","Disney+","Disney+",[r"DISNEY ?PLUS",r"DISNEY\+",r"DISNEYPLUS"],"video",True,"web","https://help.disneyplus.com/article/disneyplus-cancel-subscription"),
 ("max","Max","Max","Max",[r"^MAX\b",r"HBO ?MAX",r"\bHBOMAX"],"video",True,"web","https://help.max.com/"),
 ("peacock","Peacock","Peacock","Peacock",[r"PEACOCK"],"video",True,"web","https://www.peacocktv.com/help"),
 ("paramount_plus","Paramount+","Paramount+","Paramount+",[r"PARAMOUNT"],"video",True,"web","https://help.paramountplus.com/"),
 ("youtube_premium","YouTube Premium","YouTube Premium","YouTube Premium",[r"YOUTUBE ?PREMIUM",r"GOOGLE\*YOUTUBE ?PREM",r"YOUTUBEPREMIUM"],"video",True,"google","https://support.google.com/youtube/answer/6308278"),
 ("youtube_tv","YouTube TV","YouTube TV","YouTube TV",[r"YOUTUBE ?TV",r"GOOGLE\*YOUTUBE ?TV"],"video",False,"google","https://support.google.com/youtubetv/answer/7128580"),
 ("crunchyroll","Crunchyroll","Crunchyroll","Crunchyroll",[r"CRUNCHYROLL"],"video",True,"web","https://help.crunchyroll.com/"),
 ("espn_plus","ESPN+","ESPN+","ESPN+",[r"ESPN"],"video",True,"web","https://help.espnplus.com/"),
 ("sling","Sling TV","Sling TV","Sling TV",[r"\bSLING"],"video",False,"web","https://www.sling.com/help"),
 ("fubo","Fubo","Fubo","Fubo",[r"FUBO"],"video",False,"web","https://support.fubo.tv/"),
 ("starz","Starz","Starz","Starz",[r"\bSTARZ"],"video",True,"web","https://www.starz.com/us/en/faq"),
 ("discovery_plus","discovery+","discovery+","discovery+",[r"DISCOVERY ?PLUS",r"DISCOVERY\+"],"video",True,"web","https://help.discoveryplus.com/"),
 ("amc_plus","AMC+","AMC+","AMC+",[r"AMC ?PLUS",r"AMC\+"],"video",True,"web","https://www.amcplus.com/faq"),
 ("britbox","BritBox","BritBox","BritBox",[r"BRITBOX"],"video",True,"web","https://www.britbox.com/us/help"),
 ("iqiyi","iQIYI","愛奇藝","爱奇艺",[r"IQIYI",r"IQ\.COM"],"video",True,"web","https://www.iq.com/"),
 ("youku","Youku","優酷","优酷",[r"YOUKU"],"video",True,"web","https://www.youku.com/"),
 ("wetv","WeTV (Tencent Video)","WeTV 騰訊視頻","WeTV 腾讯视频",[r"\bWETV\b",r"TENCENT ?VIDEO"],"video",True,"web","https://wetv.vip/"),
 ("tvb_anywhere","TVB Anywhere","TVB Anywhere","TVB Anywhere",[r"TVB"],"video",True,"web","https://www.tvbanywhere.com/"),
 ("viki","Rakuten Viki","Rakuten Viki","Rakuten Viki",[r"\bVIKI\b"],"video",True,"web","https://support.viki.com/"),
 ("spotify","Spotify","Spotify","Spotify",[r"SPOTIFY"],"music",False,"web","https://support.spotify.com/us/article/cancel-premium/"),
 ("apple","Apple (App Store, iCloud+, Apple TV+, Apple Music)","Apple（App Store、iCloud+、Apple TV+、Apple Music）","Apple（App Store、iCloud+、Apple TV+、Apple Music）",[r"APPLE\.COM/BILL",r"^APPLE\.COM",r"ITUNES"],"software",True,"apple","https://support.apple.com/en-us/118428"),
 ("amazon_music","Amazon Music Unlimited","Amazon Music Unlimited","Amazon Music Unlimited",[r"AMAZON ?MUSIC",r"AMZN ?MUSIC"],"music",True,"amazon","https://www.amazon.com/music/settings"),
 ("tidal","Tidal","Tidal","Tidal",[r"\bTIDAL\b"],"music",True,"web","https://support.tidal.com/"),
 ("pandora","Pandora","Pandora","Pandora",[r"PANDORA"],"music",True,"web","https://help.pandora.com/"),
 ("siriusxm","SiriusXM","SiriusXM","SiriusXM",[r"SIRIUS"],"music",True,"web","https://www.siriusxm.com/support"),
 ("audible","Audible","Audible","Audible",[r"AUDIBLE"],"books",True,"web","https://help.audible.com/"),
 ("kindle_unlimited","Kindle Unlimited","Kindle Unlimited","Kindle Unlimited",[r"KINDLE ?(UNLTD|UNLIMITED|SVCS)"],"books",True,"amazon","https://www.amazon.com/kindle-dbs/ku/ku-central"),
 ("kkbox","KKBOX","KKBOX","KKBOX",[r"KKBOX"],"music",True,"web","https://help.kkbox.com/"),
 ("amazon_prime","Amazon Prime","Amazon Prime","Amazon Prime",[r"AMAZON PRIME",r"PRIME MEMBERSHIP",r"AMZN PRIME"],"shopping",True,"amazon","https://www.amazon.com/mc"),
 ("chatgpt","ChatGPT Plus","ChatGPT Plus","ChatGPT Plus",[r"OPENAI",r"CHATGPT"],"software",True,"web","https://help.openai.com/en/articles/7232927-how-do-i-cancel-my-chatgpt-plus-subscription"),
 ("microsoft_365","Microsoft 365","Microsoft 365","Microsoft 365",[r"MICROSOFT\*?.*365",r"MSFT\*?.*365",r"MICROSOFT\*MICROSOFT 365"],"software",True,"web","https://support.microsoft.com/en-us/account-billing/cancel-a-microsoft-subscription-b1c8be5d-f1b6-4b5c-8f8f-8a7a1d0d55e5"),
 ("xbox","Xbox Game Pass","Xbox Game Pass","Xbox Game Pass",[r"XBOX",r"GAME ?PASS"],"gaming",True,"web","https://support.xbox.com/en-US/help/subscriptions-billing/manage-subscriptions/cancel-recurring-billing-or-subscriptions"),
 ("playstation_plus","PlayStation Plus","PlayStation Plus","PlayStation Plus",[r"PLAYSTATION",r"SONY ?INTERACTIVE",r"\bPSN\b"],"gaming",True,"web","https://www.playstation.com/en-us/support/subscriptions/cancel-playstation-subscription/"),
 ("nintendo_online","Nintendo Switch Online","Nintendo Switch Online","Nintendo Switch Online",[r"NINTENDO"],"gaming",True,"web","https://en-americas-support.nintendo.com/"),
 ("adobe","Adobe","Adobe","Adobe",[r"ADOBE"],"software",True,"web","https://helpx.adobe.com/manage-account/using/cancel-subscription.html"),
 ("dropbox","Dropbox","Dropbox","Dropbox",[r"DROPBOX"],"storage",True,"web","https://help.dropbox.com/plans/downgrade-dropbox-plans"),
 ("google_one","Google One","Google One","Google One",[r"GOOGLE ?\*?GOOGLE ?ONE",r"GOOGLE ?\*?GOOGLE STORAGE",r"GOOGLE ?\*?STORAGE",r"GOOGLE ONE"],"storage",True,"google","https://support.google.com/googleone/answer/9140429"),
 ("canva","Canva","Canva","Canva",[r"CANVA"],"software",True,"web","https://www.canva.com/help/"),
 ("grammarly","Grammarly","Grammarly","Grammarly",[r"GRAMMARLY"],"software",True,"web","https://support.grammarly.com/"),
 ("onepassword","1Password","1Password","1Password",[r"1PASSWORD"],"software",True,"web","https://support.1password.com/"),
 ("nordvpn","NordVPN","NordVPN","NordVPN",[r"NORD ?VPN",r"NORDSEC"],"software",True,"web","https://support.nordvpn.com/"),
 ("expressvpn","ExpressVPN","ExpressVPN","ExpressVPN",[r"EXPRESS ?VPN"],"software",True,"web","https://www.expressvpn.com/support/"),
 ("zoom","Zoom","Zoom","Zoom",[r"ZOOM\.US",r"\bZOOM\b"],"software",True,"web","https://support.zoom.com/"),
 ("notion","Notion","Notion","Notion",[r"NOTION"],"software",True,"web","https://www.notion.com/help"),
 ("duolingo","Duolingo","Duolingo","Duolingo",[r"DUOLINGO"],"education",True,"web","https://support.duolingo.com/"),
 ("linkedin_premium","LinkedIn Premium","LinkedIn Premium","LinkedIn Premium",[r"LINKEDIN"],"software",True,"web","https://www.linkedin.com/help/linkedin/answer/a1338574"),
 ("github","GitHub","GitHub","GitHub",[r"GITHUB"],"software",True,"web","https://docs.github.com/en/billing"),
 ("norton","Norton","Norton","Norton",[r"NORTON"],"software",True,"web","https://support.norton.com/"),
 ("mcafee","McAfee","McAfee","McAfee",[r"MCAFEE"],"software",True,"web","https://www.mcafee.com/support/"),
 ("nytimes","New York Times","紐約時報","纽约时报",[r"NYTIMES",r"NEW YORK TIMES",r"\bNYT\b"],"news",True,"web","https://help.nytimes.com/hc/en-us"),
 ("wsj","Wall Street Journal","華爾街日報","华尔街日报",[r"\bWSJ\b",r"WALL ST(REET)? JOURNAL",r"DOW JONES"],"news",True,"web","https://customercenter.wsj.com/"),
 ("washington_post","Washington Post","華盛頓郵報","华盛顿邮报",[r"WASHINGTON ?POST",r"WAPO"],"news",True,"web","https://helpcenter.washingtonpost.com/"),
 ("economist","The Economist","經濟學人","经济学人",[r"ECONOMIST"],"news",True,"web","https://myaccount.economist.com/"),
 ("la_times","Los Angeles Times","洛杉磯時報","洛杉矶时报",[r"LA ?TIMES",r"LOS ANGELES TIMES"],"news",True,"web","https://membership.latimes.com/"),
 ("medium","Medium","Medium","Medium",[r"MEDIUM\.COM",r"\bMEDIUM\b"],"news",True,"web","https://help.medium.com/"),
 ("patreon","Patreon","Patreon","Patreon",[r"PATREON"],"other",True,"web","https://support.patreon.com/"),
 ("planet_fitness","Planet Fitness","Planet Fitness","Planet Fitness",[r"PLANET ?FIT",r"^PF\*PLANET"],"fitness",True,"store","https://www.planetfitness.com/about-planet-fitness/customer-service"),
 ("peloton","Peloton","Peloton","Peloton",[r"PELOTON"],"fitness",True,"web","https://support.onepeloton.com/"),
 ("strava","Strava","Strava","Strava",[r"STRAVA"],"fitness",True,"web","https://support.strava.com/"),
 ("classpass","ClassPass","ClassPass","ClassPass",[r"CLASSPASS"],"fitness",False,"web","https://help.classpass.com/"),
 ("la_fitness","LA Fitness","LA Fitness","LA Fitness",[r"LA ?FITNESS"],"fitness",True,"store","https://www.lafitness.com/"),
 ("twenty_four_hour","24 Hour Fitness","24 Hour Fitness","24 Hour Fitness",[r"24 ?HOUR ?FIT"],"fitness",True,"store","https://www.24hourfitness.com/"),
 ("headspace","Headspace","Headspace","Headspace",[r"HEADSPACE"],"wellness",True,"web","https://help.headspace.com/"),
 ("calm","Calm","Calm","Calm",[r"\bCALM\b",r"CALM\.COM"],"wellness",True,"web","https://support.calm.com/"),
 ("noom","Noom","Noom","Noom",[r"\bNOOM\b"],"wellness",True,"web","https://www.noom.com/support/"),
 ("dashpass","DoorDash DashPass","DoorDash DashPass","DoorDash DashPass",[r"DASHPASS",r"DOORDASH ?DASHPASS"],"food",True,"web","https://help.doordash.com/"),
 ("uber_one","Uber One","Uber One","Uber One",[r"UBER ?\*?ONE",r"UBER ?\*?PASS"],"food",True,"web","https://help.uber.com/"),
 ("instacart_plus","Instacart+","Instacart+","Instacart+",[r"INSTACART ?\+?\s?(PLUS|MEMBERSHIP)",r"INSTACART\+"],"food",True,"web","https://www.instacart.com/help"),
 ("grubhub_plus","Grubhub+","Grubhub+","Grubhub+",[r"GRUBHUB ?\+",r"GRUBHUB ?PLUS"],"food",True,"web","https://customer-care.grubhub.com/"),
 ("hellofresh","HelloFresh","HelloFresh","HelloFresh",[r"HELLO ?FRESH"],"food",False,"web","https://www.hellofresh.com/about/faq"),
 ("walmart_plus","Walmart+","Walmart+","Walmart+",[r"WALMART ?\+",r"WALMART ?PLUS",r"WMT ?PLUS"],"shopping",True,"web","https://www.walmart.com/help"),
 ("costco","Costco membership","Costco 會籍","Costco 会籍",[r"COSTCO ?(MEMBER|MBR|ANNUAL)"],"shopping",True,"store","https://customerservice.costco.com/"),
 ("ring","Ring Protect","Ring Protect","Ring Protect",[r"\bRING\b.*(PROTECT|PLAN|SUBSCR)",r"RING\.COM"],"home",True,"web","https://support.ring.com/"),
 ("tmobile","T-Mobile","T-Mobile","T-Mobile",[r"T-?MOBILE"],"phone",False,"bill","https://www.t-mobile.com/contact-us"),
 ("verizon","Verizon","Verizon","Verizon",[r"VERIZON",r"\bVZW"],"phone",False,"bill","https://www.verizon.com/support/contact-us/"),
 ("att","AT&T","AT&T","AT&T",[r"\bAT ?& ?T\b",r"\bATT\b"],"phone",False,"bill","https://www.att.com/support/contact-us/"),
 ("mint_mobile","Mint Mobile","Mint Mobile","Mint Mobile",[r"MINT ?MOBILE"],"phone",True,"bill","https://www.mintmobile.com/help/"),
 ("google_fi","Google Fi","Google Fi","Google Fi",[r"GOOGLE ?\*?FI\b"],"phone",False,"bill","https://support.google.com/fi"),
 ("spectrum","Spectrum","Spectrum","Spectrum",[r"SPECTRUM",r"CHARTER COMM"],"internet",False,"bill","https://www.spectrum.net/contact-us"),
 ("xfinity","Xfinity","Xfinity","Xfinity",[r"XFINITY",r"COMCAST"],"internet",False,"bill","https://www.xfinity.com/support/contact-us"),
 ("ladwp","LADWP","洛杉磯水電局","洛杉矶水电局",[r"LADWP",r"LA DEPT OF WATER"],"utilities",False,"bill","https://www.ladwp.com/"),
 ("socalgas","SoCalGas","SoCalGas","SoCalGas",[r"SOCALGAS",r"SO CAL GAS",r"SOUTHERN CALIFORNIA GAS"],"utilities",False,"bill","https://www.socalgas.com/"),
 ("sce","Southern California Edison","南加州愛迪生","南加州爱迪生",[r"\bSCE\b",r"SO CAL EDISON",r"SOUTHERN CALIFORNIA EDISON"],"utilities",False,"bill","https://www.sce.com/"),
 ("geico","GEICO","GEICO","GEICO",[r"GEICO"],"insurance",True,"bill","https://www.geico.com/contact-us/"),
 ("state_farm","State Farm","State Farm","State Farm",[r"STATE ?FARM"],"insurance",True,"bill","https://www.statefarm.com/customer-care"),
 ("progressive","Progressive","Progressive","Progressive",[r"PROGRESSIVE"],"insurance",True,"bill","https://www.progressive.com/contact-us/"),
]

BILL_CATS = {"phone", "internet", "utilities", "insurance"}

STEPS = {
 "web": {
  "en": ["Sign in to your {name} account on the web.", "Open {host} and find the page about cancelling.", "Cancel there and keep the confirmation email."],
  "zh-Hant": ["在網頁登入你的 {name} 帳戶。", "打開 {host}，找到取消訂閱的頁面。", "在那裏取消，並保留確認電郵。"],
  "zh-Hans": ["在网页登录你的 {name} 账户。", "打开 {host}，找到取消订阅的页面。", "在那里取消，并保留确认邮件。"],
 },
 "apple": {
  "en": ["On iPhone or iPad, open Settings and tap your name.", "Tap Subscriptions, then the one you want to stop.", "Tap Cancel Subscription. Apple's guide has other devices."],
  "zh-Hant": ["在 iPhone 或 iPad 打開「設定」，點你的名字。", "點「訂閱項目」，再點想停止的那一項。", "點「取消訂閱」。其他裝置可看 Apple 的說明。"],
  "zh-Hans": ["在 iPhone 或 iPad 打开“设置”，点你的名字。", "点“订阅”，再点想停止的那一项。", "点“取消订阅”。其他设备可看 Apple 的说明。"],
 },
 "google": {
  "en": ["Sign in to the Google account that pays for {name}.", "Open {host} and follow the steps for cancelling.", "Check that the end date is shown on your account."],
  "zh-Hant": ["登入付款給 {name} 的 Google 帳戶。", "打開 {host}，按取消步驟操作。", "確認帳戶上顯示了結束日期。"],
  "zh-Hans": ["登录付款给 {name} 的 Google 账户。", "打开 {host}，按取消步骤操作。", "确认账户上显示了结束日期。"],
 },
 "amazon": {
  "en": ["Sign in to Amazon.", "Open {host} (Memberships and Subscriptions).", "Choose the membership and end it, then check the end date."],
  "zh-Hant": ["登入 Amazon。", "打開 {host}（Memberships and Subscriptions）。", "選擇該會籍並結束它，再確認結束日期。"],
  "zh-Hans": ["登录 Amazon。", "打开 {host}（Memberships and Subscriptions）。", "选择该会籍并结束它，再确认结束日期。"],
 },
 "store": {
  "en": ["{name} may not let you cancel online.", "Check {host} for the current way to cancel, such as at your club or by letter.", "Ask for written confirmation and keep it."],
  "zh-Hant": ["{name} 可能不能在網上取消。", "到 {host} 查看現時的取消方法，例如到分店或寄信。", "要求書面確認並保留。"],
  "zh-Hans": ["{name} 可能不能在网上取消。", "到 {host} 查看现时的取消方法，例如到门店或寄信。", "要求书面确认并保留。"],
 },
 "bill": {
  "en": ["This is a household bill, not a subscription.", "To change or stop it, contact {name} through {host}."],
  "zh-Hant": ["這是家庭賬單，不是訂閱。", "如要更改或停止，請透過 {host} 聯絡 {name}。"],
  "zh-Hans": ["这是家庭账单，不是订阅。", "如要更改或停止，请通过 {host} 联系 {name}。"],
 },
}

out = []
for (sid, name, zt, zs, pats, cat, yearly, method, url) in S:
    host = url.split("/")[2]
    names = {"en": name, "zh-Hant": zt, "zh-Hans": zs}
    steps = {lang: [s.format(name=names[lang], host=host) for s in STEPS[method][lang]] for lang in ("en", "zh-Hant", "zh-Hans")}
    out.append({
        "id": sid, "name": name, "name_zh_hant": zt, "name_zh_hans": zs, "patterns": pats,
        "category": cat, "kind": "bill" if cat in BILL_CATS else "subscription", "yearly_possible": yearly,
        "cancel_method": method, "cancel_url": url, "cancel_steps": steps, "source_url": url, "checked_on": CHECKED,
    })

root = pathlib.Path(__file__).resolve().parent.parent
(root / "data" / "services.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n")
print(len(out), "services")
