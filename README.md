# 台股大戶動向觀察站（免費 MVP）

這是一個可部署到 GitHub Pages 的靜態網頁。GitHub Actions 於台灣時間約 18:00（週一至週五）抓取公開盤後資料，更新 `data/ranking.json`，網頁讀取該 JSON 顯示每日排行。

## 目前版本的範圍與限制

- **已實作：** 證交所上市股票日行情、近5個交易日外資／投信買賣超、DMI(14)、近5日與20日報酬率、20日均線偏離、流動性與單日波動風險評分。
- **尚未實作：** 上櫃股票、集保戶股權分散表（每週）、券商分點買賣超。歷史技術指標目前僅對成交量前250檔抓取足夠日線；其餘股票的技術資料可能不足。
- 因此本工具目前是「大戶可能進場的代理訊號」，**不能辨識真實大戶，也不應將法人買賣超直接視為大戶進出**。
- 歷史成交量均值目前只對成交量較大的前 250 檔拉取；其他股票成交量比可能顯示「—」。這是為了減少對官方 API 的請求負載。
- 免費公開 API 可能調整格式、延遲或限流。行情更新排程設於台灣時間約 18:00，且成交量前 250 檔若當日歷史收盤資料已可取得，會優先使用該收盤價交叉校正。遇到上游異常時需查看 Actions 執行紀錄。

## 免費部署（約 10 分鐘）

1. 登入或註冊 GitHub。
2. 建立一個新的 **Public repository**，例如 `tw-stock-whale-tracker`。
3. 將本資料夾內的所有檔案上傳至 repository 根目錄（保留 `.github/workflows/update.yml`）。
4. 進入 **Settings → Pages**，在 Build and deployment 選 `Deploy from a branch`，Branch 選 `main`、資料夾選 `/ (root)`，儲存。
5. 進入 **Actions**，允許啟用 workflows。打開 `Update stock data`，點 `Run workflow` 手動跑第一次更新。
6. 等 workflow 成功後，網站網址通常會是 `https://你的GitHub帳號.github.io/tw-stock-whale-tracker/`。
7. 網站打開後按「重新載入」即可讀取最新排行。GitHub Pages 與 GitHub Actions 對公開 repository 的個人免費使用通常可免費使用；請以 GitHub 當下方案規則為準。

## 資料更新頻率

| 資料 | 頻率 | 本版狀態 |
|---|---|---|
| 上市股票行情 | 每交易日盤後 | 已接入 |
| 外資／投信／自營商買賣超 | 每交易日盤後 | 已接入（T86） |
| 集保股權分散表 | 每週 | 尚未接入 |
| 券商分點買賣超 | 依來源而定；部分官方服務有驗證或授權限制 | 尚未接入 |
| 網站排行 JSON | GitHub Actions 工作流程排程，每週一至五約 18:00 台灣時間 | 已設定 |

## 計分邏輯（DMI＋法人版）

總分100分：投信籌碼20分、外資籌碼15分、DMI技術訊號35分、價格位置20分、交易品質與風險10分。

- **投信20分：** 近5日連續買超、買超天數、5日累計買超相對成交量。
- **外資15分：** 近5日連續買超、買超天數、5日累計買超相對成交量。
- **DMI 35分：** +DI(14)上穿-DI(14)，交叉日算第1天、有效至交叉後第2個交易日（共3個交易日）15分；-DI最近3個交易日逐日下降10分；ADX最近3個交易日逐日下降10分。
- **價格位置20分：** 近5日報酬10分、近20日報酬6分、收盤價相對20日均線偏離4分。
- **交易品質與風險10分：** 近5日平均成交金額5分、單日波動幅度5分。
- **策略合格條件：** DMI三項條件全部成立，且近5日漲幅≤5%。總分高但未滿足這些條件的股票不會標示為策略合格。
- **分級：** 80–100「優先觀察」、65–79「持續追蹤」、0–64「一般觀察」。

分數為透明的啟發式篩選指標，並非經過回測驗證的預測模型，也不構成投資建議。若資料不足，網站會以資料完整度標記提醒；不要把缺值解讀成技術訊號已成立。

## 常見問題

**為什麼不能直接顯示「大戶買進」？**  
公開資料通常無法逐一辨識最終投資人的身份。集保資料提供持股級距的週變化，券商分點則反映該分點客戶與自營部門合計交易，不等於單一大戶。

**為什麼只有上市股票？**  
第一版優先以證交所公開 API 建立可運作的基礎版本。上櫃市場需要接入櫃買中心 API，集保週資料也需另外整合。

**資料沒更新怎麼辦？**  
到 GitHub repository → Actions → `Update stock data` 查看錯誤紀錄。也可以手動執行 workflow。API 格式若變更，需更新 `scripts/update_data.py`。

## 官方資料來源

- TWSE OpenAPI：<https://openapi.twse.com.tw/>
- TWSE 公開資料平台：<https://www.twse.com.tw/>
- TDCC 集保戶股權分散表：<https://www.tdcc.com.tw/portal/zh/smWeb/qryStock>
- 政府資料開放平台：<https://data.gov.tw/>

## 自選股即時歷史行情查詢（新增）

第二頁自選股評估現在採用兩段式查詢：
1. 股票已存在 `data/technical_cache.json` 且有至少 30 根日 K 時，優先使用 GitHub Actions 共用快取。
2. 不在快取或快取資料不足時，改由 Cloudflare Worker 查詢證交所／櫃買中心官方月行情 API，最多向前取得 60 個月資料、最多 1300 根有效日 K，再由網頁計算 MA5/10/20/60、DMI(14)、ADX、ATR(14)、K 線型態及風險區間。Worker 已加入有限併發、官方月資料快取、上市／上櫃來源探測與回退、日期及 OHLCV 欄位驗證、錯誤代碼與診斷資訊。

### 啟用即時查詢服務（一次性設定）

1. 登入 Cloudflare Dashboard → Workers & Pages → Create → Worker。
2. 建立 Worker，名稱建議使用 `tw-stock-history-api`。
3. 將本 repository 的 `worker/stock-history-worker.js` 全文貼入 Worker 編輯器並 Deploy。
4. Worker 網址已預先設定為 `https://tw-stock-history-api.dreamwu0907.workers.dev/api/history`；請確認 Cloudflare 帳號的 Workers 子網域為 `dreamwu0907`。若不同，需在 `index.html` 的 `STOCK_HISTORY_API` 改成實際 Worker 網址。
5. 等 GitHub Pages 部署完成後，第二頁輸入股票代號即可查詢。手機與電腦都使用同一個服務，不需要輸入 API Key。

Worker 僅允許本 GitHub Pages 網站來源呼叫；不需要儲存使用者資料或任何金鑰。若未完成 Worker 部署與網址設定，第二頁仍可讀取既有共用快取，但快取以外的股票會提示尚未啟用即時查詢。

**資料限制：** 僅使用日收盤歷史資料，不是盤中即時報價；官方端點可能限流或調整格式。若官方來源無法取得至少 60 根有效日 K，系統會明確顯示資料不足，不會自行補造指標。歷史原始價格尚未還原權息。


## 第二頁可靠性測試

- GitHub Actions workflow：`Page 2 reliability tests`。
- 使用模擬官方 API 的測試驗證通用代碼路由、上市／上櫃資料解析、60 根日線最低要求、快取、CORS、錯誤診斷與頁面內嵌 JavaScript 語法。
- 測試不代表已驗證官方端點的即時可用性；Worker 變更仍需部署到 Cloudflare Workers，並完成實際端點測試。
