import type { Lang } from '@pocket/shared';
import { useI18n } from '../i18n';
import { PageHead } from '../ui/bits';

type Page = 'privacy' | 'terms' | 'about';
type Block = { h?: string; p?: string[]; ul?: string[] };

const CONTENT: Record<Page, Record<Lang, Block[]>> = {
  about: {
    en: [
      { p: ['Pocket is three small tools that share one app. It is a free personal project with no accounts and no ads.'] },
      { h: 'Trips', p: ['Costs are stored on a small server so everyone with the link sees the same list. You can type a sentence such as "I paid 3,200 yen for ramen for all of us"; an AI model turns it into a form you check before saving. Totals are worked out in code, in whole cents, and settle-up finds the smallest number of payments.'] },
      { h: 'Subscriptions', p: ['Your statement files are read in your browser. Rules in code find repeating charges and price changes. Only the names of merchants Pocket does not already know are sent to the AI, without amounts or dates.'] },
      { h: 'Paperwork', p: ['Photos are read into text on your device. Card, account and Social Security numbers are replaced before the text is sent. The AI explains the document; code then checks that every amount and date it gives appears in the document, and scam rules can only add a warning, never remove one.'] },
      { h: 'Models', p: ['Text is read with PaddleOCR running in your browser. The AI model is Gemma 4 on Cloudflare Workers AI. Exchange rates are European Central Bank reference rates.'] },
    ],
    'zh-Hant': [
      { p: ['Pocket 是放在同一個應用程式裡的三個小工具。它是免費的個人專案，不用帳戶，沒有廣告。'] },
      { h: '旅行分帳', p: ['支出存在一台小伺服器上，所以有連結的人都看到同一份清單。你可以打一句話，例如「我付了 3,200 日圓請大家吃拉麵」，AI 會把它變成表格，你檢查後才儲存。總數由程式以整數分計算，結算會找出最少的轉帳次數。'] },
      { h: '訂閱', p: ['月結單檔案在你的瀏覽器裡讀取。程式規則找出重複扣款和價格變化。只有 Pocket 未認識的商戶名稱會傳給 AI，不含金額或日期。'] },
      { h: '文件', p: ['相片在你的裝置上轉成文字。信用卡、帳戶和社會安全號碼在傳送前會被替換。AI 解釋文件後，程式會檢查它給出的每個金額和日期都在文件裡出現；詐騙規則只會加上警告，不會移除警告。'] },
      { h: '模型', p: ['文字由在瀏覽器裡執行的 PaddleOCR 讀取。AI 模型是 Cloudflare Workers AI 上的 Gemma 4。匯率是歐洲中央銀行的參考匯率。'] },
    ],
    'zh-Hans': [
      { p: ['Pocket 是放在同一个应用里的三个小工具。它是免费的个人项目，无需账户，没有广告。'] },
      { h: '旅行分账', p: ['花费存在一台小服务器上，所以有链接的人都看到同一份清单。你可以打一句话，例如“我付了 3,200 日元请大家吃拉面”，AI 会把它变成表格，你检查后才保存。总数由程序以整数分计算，结算会找出最少的转账次数。'] },
      { h: '订阅', p: ['账单文件在你的浏览器里读取。程序规则找出重复扣款和价格变化。只有 Pocket 不认识的商户名称会发给 AI，不含金额或日期。'] },
      { h: '文件', p: ['照片在你的设备上转成文字。银行卡、账户和社会安全号码在发送前会被替换。AI 解释文件后，程序会检查它给出的每个金额和日期都在文件里出现；诈骗规则只会加上警告，不会移除警告。'] },
      { h: '模型', p: ['文字由在浏览器里运行的 PaddleOCR 识别。AI 模型是 Cloudflare Workers AI 上的 Gemma 4。汇率是欧洲央行的参考汇率。'] },
    ],
  },
  privacy: {
    en: [
      { h: 'What is stored', ul: ['Trips: the trip name, place, member names and costs, on a Cloudflare server. A trip is deleted after 365 days without changes, or when someone deletes it.', 'Deleted costs are kept for 30 days so they can be restored.', 'On your device: the trips you opened, which member you are, and your language.'] },
      { h: 'What is sent and not stored', ul: ['Sentences and receipt text you ask Pocket to read, sent to the AI model and not kept.', 'Document text with account numbers replaced, sent to the AI model and not kept.', 'Merchant names Pocket does not recognize, without amounts or dates.'] },
      { h: 'What never leaves your device', ul: ['Photos and PDF files.', 'Statement files and their amounts.', 'The account numbers Pocket hides before sending a document.'] },
      { h: 'Logs and limits', p: ['The server keeps daily counts (for example, how many trips were made) and a salted, daily-changing hash of your IP address to limit abuse. Request bodies are not logged. There are no cookies, analytics or third-party scripts.'] },
    ],
    'zh-Hant': [
      { h: '會儲存甚麼', ul: ['旅行：旅行名稱、地點、成員名字和支出，存在 Cloudflare 伺服器上。365 天沒有修改，或有人刪除時，旅行會被刪除。', '已刪除的支出保留 30 天，方便還原。', '在你的裝置上：你打開過的旅行、你是哪位成員、你的語言。'] },
      { h: '會傳送但不儲存', ul: ['你要 Pocket 讀取的句子和收據文字，傳給 AI 模型，不會保留。', '替換了帳號的文件文字，傳給 AI 模型，不會保留。', 'Pocket 不認識的商戶名稱，不含金額或日期。'] },
      { h: '永遠不會離開你的裝置', ul: ['相片和 PDF 檔案。', '月結單檔案和其中的金額。', 'Pocket 在傳送文件前隱藏的帳號。'] },
      { h: '記錄和限制', p: ['伺服器保存每日計數（例如建立了多少個旅行），以及加鹽、每日更換的 IP 位址雜湊值，用來防止濫用。請求內容不會被記錄。沒有 Cookie、分析工具或第三方程式碼。'] },
    ],
    'zh-Hans': [
      { h: '会存储什么', ul: ['旅行：旅行名称、地点、成员名字和花费，存在 Cloudflare 服务器上。365 天没有修改，或有人删除时，旅行会被删除。', '已删除的花费保留 30 天，方便恢复。', '在你的设备上：你打开过的旅行、你是哪位成员、你的语言。'] },
      { h: '会发送但不存储', ul: ['你要 Pocket 读取的句子和小票文字，发给 AI 模型，不会保留。', '替换了账号的文件文字，发给 AI 模型，不会保留。', 'Pocket 不认识的商户名称，不含金额或日期。'] },
      { h: '永远不会离开你的设备', ul: ['照片和 PDF 文件。', '账单文件和其中的金额。', 'Pocket 在发送文件前隐藏的账号。'] },
      { h: '日志和限制', p: ['服务器保存每日计数（例如创建了多少个旅行），以及加盐、每日更换的 IP 地址哈希值，用来防止滥用。请求内容不会被记录。没有 Cookie、分析工具或第三方脚本。'] },
    ],
  },
  terms: {
    en: [
      { p: ['Pocket is a free personal project, offered as is, with no warranty. It may change or stop at any time.'] },
      { p: ['Pocket explains documents and finds patterns in statements. It does not give legal, tax or financial advice. Check anything important with the sender, your bank or a professional.', 'AI can be wrong. Pocket checks amounts and dates against your document, but always read the original before you pay or act.', 'Exchange rates are reference rates, not the rate your card or bank charged.', 'Anyone with a trip edit link can change that trip. Share it only with the people on the trip.', 'Please do not use Pocket to store anything you would not want a trip-mate to see.'] },
    ],
    'zh-Hant': [
      { p: ['Pocket 是免費的個人專案，按現狀提供，沒有任何保證，可能隨時更改或停止。'] },
      { p: ['Pocket 解釋文件和找出月結單的規律，不提供法律、稅務或理財建議。重要的事請向寄件人、你的銀行或專業人士查證。', 'AI 可能出錯。Pocket 會對照文件檢查金額和日期，但付款或行動前請先看原文。', '匯率是參考匯率，不是你的信用卡或銀行實際收取的匯率。', '任何拿到旅行編輯連結的人都能修改該旅行。請只分享給同行的人。', '請不要用 Pocket 儲存你不想同行者看到的東西。'] },
    ],
    'zh-Hans': [
      { p: ['Pocket 是免费的个人项目，按现状提供，没有任何保证，可能随时更改或停止。'] },
      { p: ['Pocket 解释文件和找出账单的规律，不提供法律、税务或理财建议。重要的事请向发件人、你的银行或专业人士核实。', 'AI 可能出错。Pocket 会对照文件检查金额和日期，但付款或行动前请先看原文。', '汇率是参考汇率，不是你的银行卡或银行实际收取的汇率。', '任何拿到旅行编辑链接的人都能修改该旅行。请只分享给同行的人。', '请不要用 Pocket 存储你不想同行者看到的东西。'] },
    ],
  },
};

export function Info({ which }: { which: Page }) {
  const { t, lang } = useI18n();
  const title = t(which === 'privacy' ? 'common.privacy' : which === 'terms' ? 'common.terms' : 'common.about');
  return (
    <>
      <PageHead title={title} />
      <article className="sheet prose">
        {CONTENT[which][lang].map((b, i) => (
          <section key={i} className="stack">
            {b.h && <h2>{b.h}</h2>}
            {b.p?.map((x, j) => <p key={j}>{x}</p>)}
            {b.ul && <ul>{b.ul.map((x, j) => <li key={j}>{x}</li>)}</ul>}
          </section>
        ))}
      </article>
    </>
  );
}
