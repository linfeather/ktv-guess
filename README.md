# KTV 猜歌趴

聽前奏猜歌名，再接下一句歌詞。音樂直接從 YouTube 線上播放，歌詞在播放時向 LRCLIB 歌詞庫查詢，資料夾裡沒有任何音樂或歌詞檔。

A party game: guess the song title from the intro, then sing the next lyric line. Music streams from YouTube; lyrics are looked up live from the LRCLIB database. No music or lyric files are stored in this folder.

## 線上版 / Online version

用 Chrome 或 Edge 打開 <https://linfeather.github.io/ktv-guess/> 就能玩，不用安裝任何東西。下面的 `start.bat` 是在自己電腦上、從這個資料夾開同一個遊戲的方式。

Open <https://linfeather.github.io/ktv-guess/> in Chrome or Edge to play; there is nothing to install. `start.bat` below runs the same game from this folder on your own computer.

## 在自己電腦上開 / Running it from this folder

1. 在這個資料夾點兩下 `start.bat`（Mac 點 `start.command`）。它會開一個小的本機網頁伺服器，然後自動打開 `http://localhost:8765/`。黑色視窗要留著，關掉就停了。
2. 把遊戲視窗拖到投影的螢幕（Windows 顯示設定選「延伸」），按 `F` 進全螢幕。
3. 在開始畫面按「開啟主持人後台」，後台視窗留在自己的螢幕。
4. 按「開始」，再按 `N` 播第一首。

需要電腦裝有 Python 或 Node.js（`start.bat` 用它開伺服器），以及用 Chrome 或 Edge。不能直接點兩下 `index.html`：YouTube 會拒絕播放（錯誤 153）。`start.bat` 點第二次不會重複啟動，只會把遊戲頁面再打開一次；8765 這個埠被別的程式佔用時，會自動改用 8766 之後的埠，網址以黑色視窗顯示的為準。

Double-click `start.bat` (Windows) or `start.command` (macOS). It starts a small local web server and opens `http://localhost:8765/`; keep its window open. Running `start.bat` a second time just reopens the game, and if another program holds port 8765 it moves to the next free port and prints the address. Drag the game window to the projector screen (display mode "Extend"), press `F` for full screen, click "開啟主持人後台" to open the host console on your own screen, then "開始" and `N` for the first song. Python must be installed, and the browser should be Chrome or Edge. Opening `index.html` directly does not work: YouTube refuses to play (error 153).

只有一個螢幕、畫面是「同步顯示」時，也可以只開遊戲視窗，全程用鍵盤控制；答案不會出現在畫面上。

## 一題的流程 / One round

| 步驟 | 按鍵 | 大螢幕 |
|---|---|---|
| 播下一首，從頭放 | `N` | 影片被遮住，歌名顯示 ？？？ |
| 給提示：年份、歌手、歌名字數 | `1` `2` `3` | 字數用 ★ 表示 |
| 公布歌名 | `R` | 顯示歌名，影片出現，繼續播 |
| 隨機挑後面一句歌詞出題 | `L` | 音樂播到那一句前自動停，顯示 ★ 和「共 N 個字」 |
| 下一句就出題 | `K` | 同上，停在最近的下一句 |
| 提示一個字 | `H` | 翻開一顆星 |
| 求救：三選一 | `Q` | 出現 A／B／C 三句，只有一句是對的（猜歌名時按，是三個歌名） |
| 求救：提示兩個字 | `W` | 一次翻開兩顆星 |
| 求救：求救親友 | `E` | 倒數計時（預設 30 秒），再按一次取消 |
| 公布答案 | `Enter` | 整句翻開 |
| 繼續播 | `空白鍵` | 影片回來，那一句顯示在下方 |

玩法參考《百萬大歌星》：每隊有「三選一、兩個字、求救親友」三種求救，各一次。在後台「分數」那一格點隊伍旁的求救，就會用掉、在大螢幕生效，大螢幕分數旁的小圓點會熄掉；點錯再點一下還回去。直接按 `Q` `W` `E` 則不算在任何一隊頭上。

不想記按鍵的話：後台右上角黃色的大按鈕永遠是「下一步」（公布歌名 → 出歌詞題 → 公布答案 → 繼續播放），換歌按粉紅色的「下一首」。後台上方有一行字會寫現在該按什麼，「教學」按鈕裡有完整說明。

The lifelines follow the TV show 百萬大歌星: three choices (`Q`), two characters (`W`) and ask-a-friend with a countdown (`E`), one of each per team, used from the team rows in the host console. The yellow button at the top right of the host console always performs the next step of the round.

其他：`空白鍵` 播放／暫停，`←` `→` 倒退／快轉 5 秒，`↑` `↓` 音量，`V` 遮住／顯示影片，`S` 分數，`Esc` 取消出題，`P` 回上一首。

## 歌詞時間不準的時候 / When the music stops at the wrong moment

每首歌在歌單裡有一個點：綠色是歌詞時間已經和這支影片對好，黃色是「需對時」，灰色是當場才查。

抽歌時預設先出綠色的歌，綠色出完才輪到黃色，最後是灰色；隨機只在同一種顏色裡洗牌。想要全部混在一起抽，到「設定」取消「歌詞已對好時間的歌先出，其餘排後面」。

By default songs with matched lyric timing (green) are drawn first, then the ones to check (yellow), then the rest (grey); shuffling only mixes within a colour. Untick "歌詞已對好時間的歌先出，其餘排後面" in 設定 to draw from everything at once.

後台中間的歌詞清單會標出「現在唱到哪一句」。如果亮的那句和實際唱的不一樣：

- 聽到某一句開唱的瞬間，按那一句右邊的「對時」，或按 `T`。
- 差一點點就按 `[`、`]` 微調 0.25 秒。

對過一次會記住。設定裡可以勾「只出歌詞已同步的歌」。

If a line lights up in the host console at the wrong time, press 對時 next to a line at the moment it starts being sung (or press `T`), and nudge with `[` / `]`. The correction is remembered per song.

## 加歌 / Adding songs

後台「歌單管理」，一行一首：

```
https://www.youtube.com/watch?v=xxxxxxxxxxx | 歌名 | 歌手 | 2012
```

內建歌單在 `songs.js`，可以直接改。每首的欄位：`yt` 影片代碼、`title`、`artist`、`year`、`start`（從第幾秒開始播）、`lrc`（LRCLIB 的歌詞編號）、`sync`（`ok` 或 `check`）。

## 常見狀況 / Troubleshooting

- **播出廣告**：YouTube 有時會在歌曲前插廣告。大螢幕會自動顯示廣告畫面並寫「廣告時間」；等它播完，或把滑鼠移到大螢幕點影片上的「略過」，歌會自己從頭開始，畫面也會自動遮回去。用已登入 YouTube Premium 的瀏覽器不會有廣告。
- **大螢幕寫「請在這個視窗點一下」**：瀏覽器擋了自動播放，在那個視窗點一下就好。
- **這首播不出來**：上傳者關閉了嵌入，或影片被下架。按 `N` 換下一首，或在歌單把它停用。
- **後台顯示「尚未連到大螢幕」**：兩個視窗要在同一個瀏覽器、同一個網址開（都用線上版，或都用 `localhost:8765`）。

## 來源 / Credits

- 玩法參考開源專案 [GuessSong](https://github.com/Waynting/GuessSong)（MIT）。這裡的程式是另外寫的，改用 YouTube 播放並加上歌詞題。
- 歌詞：[LRCLIB](https://lrclib.net)。簡繁轉換：[opencc-js](https://github.com/nk2028/opencc-js)（MIT，放在 `vendor/`）。
