# PDF 原版面翻譯 PDF Translator

免費線上工具：版面與圖表完全不變，只翻譯文字。手機、電腦瀏覽器直接使用，
檔案不會上傳到任何伺服器（僅文字內容送翻譯服務）。

**使用網址：** https://sancola1219-collab.github.io/pdf-translator/

## 使用方式
1. 選擇原文語言（可自動偵測）與目標語言（繁中／简中／English／日本語／한국어／Deutsch）
2. 點擊選擇或拖入 PDF 檔案
3. 等待逐頁翻譯完成，下載翻譯後 PDF

## 限制
- 輸出為圖像式 PDF（閱讀、列印正常；譯文無法反白複製）
- 掃描版 PDF 暫不支援
- 譯文為機器翻譯，重要文件請人工複核

## 開發
純靜態網站，無建置步驟。

- 單元測試：`node --test test/fit-text.test.mjs test/blocks.test.mjs test/translator.test.mjs`
- 無頭端對端測試（需 `npm install`，會呼叫真實翻譯服務）：
  將測試 PDF 放到 `test/fixtures/sample.pdf` 後執行 `node test/e2e-node.mjs en 3`，
  輸出圖片在 `test/e2e-out/`
