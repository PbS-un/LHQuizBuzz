# LHQuizBuzz

選擇題搶答 App。每場一位主持，最多 30 隊，每隊一部 iPad，亦可用手機。iPad 直向的大型搶答鍵置於題目下方，橫向時置於題目旁。搶到的隊伍口頭回答，主持判定對錯並按 10 分為單位調分。GitHub Pages 提供網頁，Supabase 保存比賽及即時結果。

| 入口 | 用途 |
| --- | --- |
| #/host | 主持登入、上傳題單、控制回合和比分 |
| #/play | 隊伍入場、看題、搶答 |
| #/display | 透過主持分享的唯讀連結投影 |

## 主持操作

1. 主持端使用固定帳號 admin 或 RebeccaTai。輸入對應密碼後即可建立比賽。每場比賽由建立該場的帳號操作。下載 [Excel 題目範本](public/LHQuizBuzz-template.xlsx)，更換示例題後上傳，逐題預覽並確認載入。
2. 開啟投影，讓學生掃 QR Code，或分享入場網址和房間碼。點選「開啟音效」後，投影會在隊伍搶答成功時播放提示音。
3. 顯示第一題後讀題，再按「開放搶答」。以資料庫最先受理的有效請求為準。搶到的隊伍口頭回答。
4. 按「答對」或「答錯」，再按需要調分。答錯的隊伍本題不能再搶，主持可讓其餘隊伍重新搶答。可為任一隊反覆加減 10 分，或撤銷最近一筆調分。
5. 完場按「結束比賽」，投影會公布排名。允許負分，同分並列。主持重新整理會恢復原場比賽，隊伍用原瀏覽器重新開啟原入場連結即可恢復身分。

題單使用第一個工作表，表頭為「題目、選項 A、選項 B、選項 C、選項 D」。每列一題，填寫 2 至 4 個連續選項，使用文字或數值。上限 250 題、檔案 1 MB、題幹 350 字、每個選項 100 字。開賽後題單固定。

## 部署到 GitHub Pages

1. 建立 GitHub 儲存庫 **LHQuizBuzz**，將本資料夾內容放在儲存庫根目錄，預設分支為 main。
2. 建立 Supabase 專案。在 SQL Editor 執行 [資料庫遷移](supabase/migrations/20261212000100_lhquizbuzz.sql)，一次即可。遷移會加入 Realtime publication。
3. 在 Supabase Auth 啟用電郵登入及匿名登入。在 Authentication → Users → Add user → Create new user 建立兩個已確認的主持帳戶。admin 對應 admin@lhquizbuzz.test，RebeccaTai 對應 rebeccatai@lhquizbuzz.test。為兩個帳戶分別填入密碼並勾選 Auto Confirm User。從 Auth → Users 複製兩個 UUID，執行下方 SQL 將帳戶加入主持名單。多人共用同一場地網絡時，把匿名登入限額調至每 IP 每小時至少 100，並在正式比賽前用場地網絡演練。 [Supabase 登入限額](https://supabase.com/docs/guides/auth/rate-limits)

   ```sql
   insert into quiz_private.hosts (user_id)
   values ('貼上 admin 帳戶 UUID'), ('貼上 RebeccaTai 帳戶 UUID')
   on conflict do nothing;
   ```

4. 在 GitHub → Settings → Secrets and variables → Actions → Variables 加入 VITE_SUPABASE_URL 和 VITE_SUPABASE_PUBLISHABLE_KEY。這兩個值會用於公開網頁，請使用 Supabase publishable key 或舊版 anon key。密碼只在 Supabase Auth 設定。 [Supabase API 金鑰](https://supabase.com/docs/guides/api/api-keys)
5. 在 GitHub → Settings → Pages 將發布來源設為 GitHub Actions。推送 main 或手動執行 Deploy LHQuizBuzz，完成後從 Pages 設定開啟站點。一般網址為 https://你的帳號.github.io/LHQuizBuzz/。 [GitHub Pages 自訂工作流程](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## 本機開發與驗收

使用 Node.js 24 及 Docker Desktop。

```powershell
npm ci
npx supabase start
Copy-Item .env.example .env.local
npm run dev
```

把 supabase start 顯示的 API URL 及 publishable key 填入 .env.local，再重新啟動。開啟 http://localhost:5173/LHQuizBuzz/。在 Supabase Studio 建立及授權本機主持帳戶，方法與雲端相同。工作簿可用 npm run template 重新產生。

```powershell
npm test
npm run build
```

npm test 驗證 PostgreSQL 權限、搶答規則、調分交易和 Excel 範本。實際 Supabase 併發及瀏覽器驗收使用獨立的測試專案或本機服務。設定 TEST_SUPABASE_URL、TEST_SUPABASE_KEY、TEST_HOST_EMAIL 和 TEST_HOST_PASSWORD，確認沒有進行中的比賽，再執行 npm run test:load。這會建立測試場次並以 30 個獨立隊伍身分搶答 100 輪，逐輪核對唯一勝方及投影身分收到的 Realtime 更新。

npm run test:browser 使用已啟動的前端和本機或測試 Supabase。可用 npx playwright-core install chromium 安裝測試瀏覽器，或用 TEST_BROWSER_PATH 指定現有 Chromium 路徑。設定 TEST_HOST_LOGIN 為 admin 或 RebeccaTai，並設定對應的 TEST_HOST_PASSWORD。用 TEST_PAGE_URL 覆寫前端網址。測試驗證上傳格式、兩隊搶答、重開、加扣分、撤銷、重連和完場，畫面截圖存至 .artifacts/。瀏覽器驗收與併發驗收依序執行，以便共用一個測試專案。

暫停本機 Supabase 可在本資料夾執行 npx supabase stop。測試使用的本機設定保存在 Git 忽略的 .env 檔案中。

