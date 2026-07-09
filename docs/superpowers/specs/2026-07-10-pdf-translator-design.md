# PDF 原版面翻譯工具 — 設計文件

日期：2026-07-10
狀態：已與使用者確認設計方向

## 目的

讓使用者（及其分享對象）在手機或電腦瀏覽器打開一個網址，選擇語言、放入 PDF 報告，
等待處理後下載「版面與圖表完全不變、文字已翻譯」的 PDF。零安裝、零註冊、零費用。

## 使用者決定（已確認）

| 決定項目 | 選擇 |
|---|---|
| 翻譯引擎 | 純免費服務（Google 翻譯等級），不需任何金鑰 |
| 語言 | 繁中、簡中、英文、日文、韓文、德文（兩兩互翻）＋原文自動偵測 |
| 輸出格式 | 方案 A：原位覆蓋式——版面圖表不變，譯文放回原位置；輸出為圖像式 PDF |
| 部署位置 | GitHub 帳號 `sancola1219-collab` 下的新 repo `pdf-translator`，用 GitHub Pages 發布 |
| 明確排除 | 不動使用者現有的 `taiwan-island-life` repo |

完成後網址：`https://sancola1219-collab.github.io/pdf-translator/`

## 架構

純前端單頁應用（SPA），無後端、無建置步驟：

```
pdf-translator/
├── index.html          # 單頁介面（語言選擇、檔案區、進度、預覽、下載）
├── css/style.css       # 手機優先的響應式樣式
├── js/
│   ├── app.js          # UI 狀態機：閒置 → 處理中 → 完成/部分失敗
│   ├── pdf-engine.js   # PDF 解析、文字區塊定位、頁面渲染、譯文回填、輸出組裝
│   ├── translator.js   # 翻譯服務抽象層（主服務 + 備援 + 重試 + 節流）
│   └── vendor/         # pdf.js、jsPDF（本地打包，不依賴外部 CDN）
└── docs/superpowers/specs/  # 本文件
```

所有處理在使用者裝置內完成；只有純文字內容送到翻譯服務。檔案本體不上傳任何伺服器。

## 元件說明

### translator.js — 翻譯服務層
- 介面：`translate(textArray, sourceLang, targetLang) → translatedArray`
- 主服務：Google 翻譯免費端點（translate.googleapis.com，client=gtx，支援 auto 偵測）
- 備援：MyMemory API（mymemory.translated.net）
- 行為：批次合併請求（減少次數）、指數退避重試、429/失敗時切換備援
- 語言代碼：zh-TW / zh-CN / en / ja / ko / de / auto

### pdf-engine.js — 核心管線（每頁）
1. pdf.js `getTextContent()` 取得文字項目及座標、字級
2. 文字項目分群：先依 Y 座標聚成「行」，再依鄰近度與字級聚成「區塊」（避免逐字碎片翻譯，
   對應先前 PPT 翻譯發現的 run 碎片化問題）
3. pdf.js 將整頁渲染到 canvas（2x 縮放以保清晰）
4. 每個區塊：取樣區塊邊緣底色 → 以底色矩形蓋掉原文 → 區塊文字送翻譯 →
   譯文以自動縮字（有下限）換行繪回原區塊範圍
5. canvas 轉 JPEG，以 jsPDF 依原頁尺寸組裝進輸出 PDF

### app.js — 介面流程
- 語言選擇（原文預設「自動偵測」，目標預設繁中）
- 檔案選擇：`<input type="file" accept="application/pdf">` ＋ 桌機拖曳區
- 進度：「第 N / 總數 頁翻譯中…」，完成頁即時縮圖預覽
- 完成：下載按鈕（jsPDF 產出）；部分失敗時列出失敗頁碼並提供「重試失敗頁」

## 錯誤處理

| 情況 | 行為 |
|---|---|
| 翻譯服務被限流 (429) | 指數退避重試 → 換備援服務 |
| 單頁處理失敗 | 標記該頁、繼續其餘頁；結束時提供單獨重試 |
| 掃描版 PDF（無文字層） | 偵測後友善提示「此檔案是掃描版，暫不支援」，不輸出空結果 |
| 檔案過大 | 超過 100 頁或 50MB 時警告可能緩慢/記憶體不足，讓使用者自行決定續行 |
| 非 PDF 檔案 | 明確錯誤訊息 |

## 已知限制（介面上誠實揭露）

- 輸出 PDF 為圖像式：閱讀、列印、分享正常，但譯文不可反白複製
- 翻譯品質為機器翻譯等級（免費服務）
- 文字疊在照片上時，覆蓋處可能有輕微色塊痕跡
- 掃描版 PDF 第一版不支援（未來可加 OCR）

## 測試

- 真實檔案測試：使用者資料夾中的「台南柳營廠規劃_效果圖_V1.pdf」
- 語言矩陣抽測：中→英、英→中、中→日 至少三個方向
- 手機模擬：以瀏覽器工具用 375px 寬度驗證操作流程
- 錯誤路徑：斷網、非 PDF 檔、掃描版 PDF

## 部署

1. 建立新 repo `sancola1219-collab/pdf-translator`（public）
2. 推送程式碼至 main
3. 啟用 GitHub Pages（main branch / root）
4. 驗證 `https://sancola1219-collab.github.io/pdf-translator/` 可開啟並完成一次真實翻譯
