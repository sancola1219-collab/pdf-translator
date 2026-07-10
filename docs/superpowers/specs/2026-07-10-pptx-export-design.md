# PPTX 匯出功能 — 設計文件

日期：2026-07-10
狀態：使用者已確認（做法 A）
基礎：pdf-translator 現有工具（見 2026-07-10-pdf-translator-design.md）

## 目的

翻譯完成後，除了現有的圖像式 PDF，同時可下載**可編輯的 PPTX**：
版面底稿不變，譯文放在真正的 PowerPoint 文字框中，開檔即可修改文字。

## 使用者決定（已確認）

| 項目 | 選擇 |
|---|---|
| PPT 形式 | 做法 A：每頁一張投影片＝「文字已擦除的整頁底圖」＋ 原位置的可編輯文字框 |
| 個別圖片 | 不拆分成獨立物件（合在底圖裡）；要換圖時使用者自行疊新圖覆蓋 |
| 下載方式 | 完成後兩顆按鈕：「下載翻譯後 PDF」「下載翻譯後 PPT」 |

## 架構變更

處理管線在「蓋掉原文之後、畫上譯文之前」多存一份快照與文字框資料：

```
processPage（修改）：
  1. 渲染整頁 → canvas
  2. 分塊、翻譯（不變）
  3. 對每個區塊：取樣底色/文字色 → 蓋掉原文        ← 到這裡為止先完成「全部區塊」的擦除
  4. 快照 cleanImage = canvas.toDataURL(JPEG)      ← 新增：擦除後、畫譯文前
     並記錄 textBoxes[] = { text, x, y, w, h, size, color }（PDF pt 座標）
  5. 畫上譯文（不變，供 PDF 與縮圖用）
  回傳 { canvas, wPt, hPt, cleanImage, textBoxes }  ← 擴充回傳值
```

注意：步驟 3 必須改為「兩段式」——先把所有區塊擦除完，再統一快照，
最後逐塊畫譯文（現行程式是逐塊「擦＋畫」，會讓快照含到已畫的譯文）。

### 新模組 js/pptx-export.js
- 介面：`buildPptx(pages) → Blob`；pages 為 processPage 回傳陣列
- 使用 PptxGenJS（本地 vendor，js/vendor/pptxgen.bundle.js，UMD 掛 window.PptxGenJS）
- 投影片尺寸：`defineLayout({ width: wPt/72, height: hPt/72 })`（吋）
- 每頁：`addImage(cleanImage 覆蓋整頁)` → 逐一 `addText`：
  - 位置/大小：pt → 吋（/72），y 由 PDF 底部座標轉為頂部座標
  - fontSize：block 字級（pt）；color：取樣的文字色（hex）
  - `valign:'top'`、`align:'left'`、`fit:'shrink'` 讓過長譯文在框內自動縮小
- 字型不指定（用簡報開啟端的系統預設），避免缺字

### UI（app.js / index.html）
- 結果區新增按鈕「下載翻譯後 PPT」
- 下載檔名：`translated_<語言>.pptx`
- PPTX 生成失敗時：alert 錯誤但不影響 PDF 下載

## 錯誤處理
- PptxGenJS 生成中丟例外 → 提示「PPT 產生失敗，PDF 不受影響」
- 翻譯失敗的頁（保留原文的頁）：沿用現有 identity-translate 後備路徑——底圖同樣擦除、文字框帶原文（仍可編輯，與 PDF 行為一致）

## 記憶體
- cleanImage 以 JPEG dataURL（quality 0.85）保存，非第二份 canvas
- 現有 50MB／100 頁警告門檻不變

## 已知限制（介面誠實揭露）
- PPT 內文字框換行位置可能與 PDF 版略有差異（PowerPoint 以自己的引擎排版）
- 個別圖片不是獨立物件；替換圖片需自行疊放新圖

## 測試
- 單元測試：pt→吋 座標轉換與 y 軸翻轉的純函數（node --test）
- 無頭 E2E：擴充 test/e2e-node.mjs 產出 .pptx，解壓驗證 slide XML 內含譯文文字框且座標合理
- 上線後使用者以手機／電腦實測開啟 PPT 可編輯文字
