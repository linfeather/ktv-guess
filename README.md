# KTV 猜歌趴

聽前奏猜歌名，再接下一句歌詞。音樂直接從 YouTube 線上播放，歌詞在播放時向 LRCLIB 歌詞庫查詢，資料夾裡沒有任何音樂或歌詞檔。

A party game: guess the song title from the intro, then sing the next lyric line. Music streams from YouTube; lyrics are looked up live from the LRCLIB database. No music or lyric files are stored in this folder.

## 線上版 / Online version

用 Google Chrome 打開 <https://linfeather.github.io/ktv-guess/> 就能玩，不用安裝任何東西。缺點是 YouTube 在這個網址比較常在歌曲前插廣告；從自己電腦的資料夾開（見下面）廣告少很多。

Open <https://linfeather.github.io/ktv-guess/> in Google Chrome to play; there is nothing to install. YouTube shows pre-roll adverts more often on this address than when the game runs from a folder on your own computer (below).

## MacBook 接電視 / MacBook with a TV

電腦當主控，電視當延伸螢幕：你看後台，大家看電視。

1. 用 HDMI 線接電視。機身上有 HDMI 孔的 MacBook Pro（2021 年以後的 14、16 吋）可以直接插，其他機型用 USB-C 轉 HDMI。
2. 「系統設定 → 顯示器」，點電視，「做為」選「延伸顯示器」，不要選「鏡像輸出」。
3. 「系統設定 → 聲音 → 輸出」選電視。之後音量用電視遙控器調。
4. 用 Google Chrome 開遊戲。在開始畫面先按「開啟主持人後台」，後台視窗留在 MacBook 螢幕。
5. 把遊戲視窗（大螢幕）拖到電視，點它一下，按 `F` 全螢幕，再按「開始」。
6. 點回後台。之後所有按鈕和快捷鍵都在後台按，電視會跟著動。

後台上面有一個**小螢幕**，跟著電視播同一支影片，沒有聲音。電視還蓋著的時候，可以先在這裡看影片長什麼樣子，再決定要不要按 `V` 顯示影片；它下面那行字會寫電視現在是「蓋住」還是「正在播出」。不用的話把「小螢幕」的勾拿掉，也比較省網路。

開場前花三分鐘彩排一次：

- 按 `N`：電視出現「？？？」的招牌，而且**聲音從電視出來**。
- 按 `R` 再按 `L`：音樂在某一句前停下，電視出現一排紅燈籠和「共幾個字」。
- 按 `Enter`：燈籠亮起來變成歌詞。按右邊「分數」的 +1，電視上的分數會跳。
- 後台中間亮起來的那一句，跟正在唱的是不是同一句。不是的話按那一句的「對時」。

Mac as the control desk, TV as an extended display. Connect by HDMI, set the TV to "Extended display" in System Settings → Displays, send sound to the TV in System Settings → Sound → Output, open the game in Google Chrome, open the host console first, then drag the game window to the TV, press `F` there and click 開始. Operate everything from the host console on the MacBook. The console has a small, silent screen that follows the TV's video, so you can see a video before showing it with `V`; the line under it says whether the TV has the video covered or is showing it, and the 小螢幕 box switches it off.

## 在自己電腦上開 / Running it from this folder

**Mac**：打開「終端機」，貼上這一行按 Return。它會把遊戲抓到目前的資料夾、開一個只有這台電腦連得到的小網頁伺服器，然後用 Chrome 打開 `http://localhost:8765/`。

```
git clone https://github.com/linfeather/ktv-guess.git && bash ktv-guess/start.command
```

已經有這個資料夾的話（例如解壓縮的 zip），在終端機打 `bash `（後面有一個空白），把 `start.command` 拖進終端機視窗，按 Return。直接點兩下 `start.command` 也可以，但從網路下載的檔案 macOS 可能會擋，所以建議用終端機。

**Windows**：在這個資料夾點兩下 `start.bat`。

兩邊都一樣：終端機（或黑色）視窗要留著，關掉就停了。再執行一次不會重複啟動，只會把遊戲頁面再打開一次；8765 這個埠被別的程式佔用時，會自動改用 8766 之後的埠，網址以視窗裡顯示的為準。電腦要裝有 Python 3 或 Node.js，瀏覽器用 Google Chrome。不能直接點兩下 `index.html`：YouTube 會拒絕播放（錯誤 153）。

On a Mac, paste the line above into Terminal: it downloads the game, serves it to this computer only and opens `http://localhost:8765/` in Chrome. With the folder already on disk, type `bash ` in Terminal, drag `start.command` into the window and press Return. On Windows, double-click `start.bat`. Keep that window open; running it again only reopens the game, and if port 8765 is taken it moves to the next free port and prints the address. Python 3 or Node.js must be installed, and the browser should be Google Chrome. Opening `index.html` directly does not work: YouTube refuses to play (error 153).

只有一個螢幕、畫面是「同步顯示」時，也可以只開遊戲視窗，全程用鍵盤控制；答案不會出現在畫面上。

## 一題的流程 / One round

| 步驟 | 按鍵 | 大螢幕 |
|---|---|---|
| 播下一首，從頭放 | `N` | 影片被遮住，歌名顯示 ？？？ |
| 給提示：年份、歌手、歌名字數 | `1` `2` `3` | 字數用 ★ 表示 |
| 公布歌名 | `R` | 顯示歌名，影片出現，繼續播 |
| 隨機挑後面一句歌詞出題 | `L` | 音樂播到那一句前自動停，顯示 ★ 和「共 N 個字」 |
| 下一句就出題 | `K` | 同上，停在最近的下一句 |
| 自己挑哪一句出題 | 在後台點 | 歌詞清單每一句右邊有「出題」：音樂照常播，不會跳，唱到那一句前自動停，不管那一句還有多久。已經唱過的句子寫「跳回出題」，按了才會跳回去。選錯了按 `Esc`，或直接點另一句 |
| 提示一個字 | `H` | 隨機翻開一顆星 |
| 求救：三選一 | `Q` | 出現 A／B／C 三句，只有一句是對的；三句字數都和答案一樣，只差在同一個地方的兩三個字（猜歌名時按，是三個歌名，歌單裡夠的話字數也一樣） |
| 求救：提示兩個字 | `W` | 一次隨機翻開兩顆星 |
| 自己選要亮哪幾個字 | 在後台點 | 出題後，後台最上面那張卡片的「這一題」把那一句排成一格一格，金底的字是電視上已經亮出來的，旁邊寫著已亮幾個字：點哪個字，電視就亮哪個字，再點一次收回去 |
| 求救：求救親友 | `E` | 倒數計時（預設 30 秒），再按一次取消 |
| 公布答案 | `Enter` | 整句翻開 |
| 繼續播 | `空白鍵` | 影片回來，那一句顯示在下方 |
| 出題後再聽一次前面 | `B` | 題目留在畫面上不變；音樂倒回 10 秒再播，播到原本停的地方自己再停。後台另有「前 20 秒」，還在播的時候再按一次就再往前倒 |

玩法參考《百萬大歌星》：每隊有「三選一、兩個字、求救親友」三種求救，各一次。在後台「分數」那一格點隊伍旁的求救，就會用掉，大螢幕分數旁的金色代幣會變成空心；「三選一」和「求救親友」同時在大螢幕生效，「兩個字」只記帳，要亮哪兩個字由你在「這一題」點。點錯再點一下還回去。直接按 `Q` `W` `E` 則不算在任何一隊頭上。

不想記按鍵的話：後台右上角黃色的大按鈕永遠是「下一步」（公布歌名 → 出歌詞題 → 公布答案 → 繼續播放），換歌按紅色的「下一首」，答對的隊伍在右邊「分數」按 +1。後台上方那張黃色便條會寫現在該按什麼，「教學」按鈕裡有完整說明。開著注音輸入法也可以直接按快捷鍵。

**按錯了**：按 `⌫`（delete 鍵）或後台右上角的「↩ 回上一步」，收回剛才那一步，可以連按。`Q` 三選一、`E` 求救親友、`1` `2` `3` 提示，同一個鍵再按一次就收回。按錯「下一首」時馬上按 `⌫`，會回到上一首原本播到的地方。按了「繼續播放」或換歌之後，前一題就不能再退回去。

**歌詞跟音樂對不上**：後台中間亮起來的那一句應該就是正在唱的。只差一兩秒時，歌手一開口唱某一句的瞬間按 `T`，或用 `]`（晚一點）`[`（早一點）微調；差很多時，按歌詞清單裡那一句右邊的「對時」；版本不對時按「換歌詞…」。修一次，這台電腦就會記住這首歌。

MV 比歌詞長很多的歌（後台會寫差幾秒）不會自動停，因為前面多的劇情或前奏會讓每一句都晚：聽到上一句唱完，點歌詞清單裡下一句右邊的「出這句」，音樂馬上停、用那一句出題，這首的時間也順便對好。音樂預設在那一句開唱前 0.6 秒停；歌詞比影片略長時會再早一點，可在「設定」調整。

Made a mistake? Press Backspace (the delete key on a Mac) or 「↩ 回上一步」 in the host console to take back the last step, repeatedly if needed; `Q`, `E` and `1` `2` `3` are also undone by pressing the same key again. If the lyrics run ahead of or behind the music, press `T` the moment a line starts, nudge with `[` and `]`, or use 「對時」 next to the line; the fix is remembered for that song on that computer.

The lifelines follow the TV show 百萬大歌星: three choices (`Q`), two characters (`W`) and ask-a-friend with a countdown (`E`), one of each per team, used from the team rows in the host console. The yellow button at the top right of the host console always performs the next step of the round.

其他：`空白鍵` 播放／暫停，`←` `→` 倒退／快轉 5 秒，`↑` `↓` 音量，`V` 遮住／顯示影片，`S` 分數，`Esc` 取消出題，`P` 回上一首。

## 玩完了：公布成績 / Ending the game

後台「分數」那一格的右上角，按「結束遊戲，公布成績」。音樂停下來，電視換成成績畫面：

- 最上面寫誰是冠軍；同分就寫「平手」，並列冠軍；還沒有人得分就不會有冠軍。
- 每一隊照名次排：名次、分數、用了幾次求救。最下面寫這一場唱了幾首。
- 分數還可以在後台改，電視會跟著變。
- 按錯了，或還想繼續玩：同一顆按鈕這時寫「回到遊戲」，按下去回到剛才那一首、那一題，音樂接著播；按 `⌫` 也可以。直接按 `N` 則是播下一首。
- 成績畫面不會清掉分數。要開新的一場：設定 → 重新開始這一場。

The button 結束遊戲，公布成績 in the console's score panel stops the music and puts the results on the TV: the winner (or a tie, with joint winners), every team by place with its score and the lifelines it used, and how many songs were sung. Scores can still be corrected. The same button then reads 回到遊戲 and takes you back to the song and the question you left; `⌫` does the same, and `N` goes on with the next song. When every song in the list has been sung, the same screen comes up by itself.

## 沒在玩的時候：MV 輪播 / MV rotation, for when no game is on

按 `M`，或後台右上角的「MV 輪播」。電視會一支接一支播完整的 MV，左下角寫著歌名、歌手和年份；一支播完自己接下一支。

- `N` 下一支，`P` 上一支，`空白鍵` 暫停，`↑` `↓` 音量。
- 想點歌：在後台「歌單」的搜尋框打歌名或歌手，點那一首，電視就改播它。
- 再按一次 `M` 回到遊戲。玩到一半的那首歌和題目都還在，先暫停著；按 `空白鍵` 繼續，或 `N` 下一首。

輪播播過的歌不算「出過」，遊戲之後照樣會抽到；遊戲接下來要抽的 150 首，輪播會先避開，從其他歌裡隨機播。歌曲進行到一半時，第一次按 `M` 只會提醒，再按一次才開始（`M` 就在 `N` 旁邊）。輪播時電視上的分數會先收起來，也不能出題。

Press `M` (or 「MV 輪播」 at the top right of the host console) and the TV plays whole music videos one after another, with the title, singer and year on a small sign. `N` skips, `P` goes back, the space bar pauses, and a click on any song in the host console's list plays that one. Press `M` again to return to the game: a song or question that was in progress comes back where it was, paused. Songs shown this way are not used up, and the rotation keeps away from the 150 songs the game draws next, playing the others in a shuffled mix. In the middle of a song the first `M` only asks for a second press, because `M` sits next to `N`.

## 歌詞時間不準的時候 / When the music stops at the wrong moment

每首歌在歌單裡有一個記號：實心綠點是歌詞時間已經和這支影片對好，半黃是「需對時」，空心是當場才查，紅色方塊是這台電腦播不了。

抽歌時預設先出實心綠點的歌，出完才輪到半黃，最後是空心；隨機只在同一種記號裡洗牌。想要全部混在一起抽，到「設定」取消「歌詞已對好時間的歌先出，其餘排後面」。

By default songs with matched lyric timing (full green dot) are drawn first, then the ones to check (half yellow), then the rest (ring); shuffling only mixes within a group. Untick "歌詞已對好時間的歌先出，其餘排後面" in 設定 to draw from everything at once.

後台中間的歌詞清單會標出「現在唱到哪一句」。如果亮的那句和實際唱的不一樣：

- 聽到某一句開唱的瞬間，按那一句右邊的「對時」，或按 `T`。
- 差一點點就按 `[`、`]` 微調 0.25 秒。

對過一次會記住。設定裡可以勾「只出歌詞已同步的歌」。

If a line lights up in the host console at the wrong time, press 對時 next to a line at the moment it starts being sung (or press `T`), and nudge with `[` / `]`. The correction is remembered per song.

## 加歌 / Adding songs

後台「歌單管理」，一行貼一個 YouTube 連結，按「加入這些歌」。歌名、歌手和年份會自動查，一首大約 2 秒：

```
https://www.youtube.com/watch?v=xxxxxxxxxxx
```

查錯了，或想自己寫，就在連結後面補上，再加一次會改掉原本的：

```
https://www.youtube.com/watch?v=xxxxxxxxxxx | 歌名 | 歌手 | 2012
```

YouTube 查不到、或不准在別的網站播放的影片不會加進去，會留在框裡。自己加的歌存在這台電腦的這個瀏覽器裡。

A bare YouTube link is enough: the console reads the video's own title through YouTube's oEmbed endpoint and asks the iTunes catalogue (Taiwan store) for the proper names and the year. Write `| title | artist | year` after the link to set them yourself or to correct a wrong guess. Songs you add are kept in this browser on this computer.

### 加一位歌手 / Adding an artist

同一個視窗往下，「加一位歌手」：寫歌手的名字，選「要幾首」（1、2、3、4、5、10、20、30、50，預設 5：很多歌手只有一兩首大家都會唱），按「找最紅的 N 首」。名單來自 iTunes 音樂目錄（台灣區）的熱門排序，每一列前面的數字就是名次；找完之後改「要幾首」，清單會直接變長或變短。

- 歌單裡已經有的歌會標出來，不用再加。
- 每一列前面有一個勾，一開始全部打勾。不要的歌把勾拿掉，或用「全選」「全不選」；沒勾的歌不會找影片，也不會加入。
- 其餘的每一首都要一支 YouTube 影片。沒有金鑰：每一列有「到 YouTube 找」的連結，把找到的影片連結貼回那一列。有金鑰：勾好之後按「替勾選的 N 首找影片」，只收歌手自己的版本（翻唱、演唱會、歌詞版都不收），找不到的留給你貼。
- 每一列都可以按「看一下」確認，不對就按「不是這支」。最後按「加入勾選的 N 首」。

金鑰是你自己的 YouTube Data API v3 金鑰：免費，在 Google Cloud 建立一個專案、啟用 YouTube Data API v3、建立一把 API 金鑰，貼進「想讓它自動找影片」裡。每天可以搜尋 100 次，一首歌用一次，所以先把不要的歌的勾拿掉再找。金鑰只存在這台電腦的這個瀏覽器裡，不會傳到大螢幕，也不會放進匯出的歌單。

"Add an artist" in the same dialog lists the artist's 20 best-known songs from the iTunes catalogue (Taiwan store) and marks the ones already in the list. Each of the others needs a YouTube video: without a key, every row has a link to YouTube's search and a box to paste the video link into; with your own YouTube Data API v3 key (free, 100 searches a day) the console searches for you and takes only the singer's own cut, leaving the rest to paste. The key is kept in this browser only: it is not sent to the big screen and is not part of the exported list.

內建歌單涵蓋 1990 到 2025 年。只想玩某個年代，就到後台「設定」→「出哪些歌」勾選：1990–1999、2000–2004、2005–2009、2010–2014、2015–2020、2021–2025。

內建歌單在 `songs.js`，可以直接改。每首的欄位：`yt` 影片代碼、`title`、`artist`、`year`、`start`（從第幾秒開始播）、`lrc`（LRCLIB 的歌詞編號）、`sync`（`ok` 或 `check`）。

## 常見狀況 / Troubleshooting

- **播出廣告**：YouTube 有時會在歌曲前插廣告。大螢幕會自動顯示廣告畫面並寫「廣告時間」；等它播完，或把滑鼠移到大螢幕點影片上的「略過」，歌會自己從頭開始，畫面也會自動遮回去。用已登入 YouTube Premium 的瀏覽器不會有廣告。
- **大螢幕寫「請在這個視窗點一下」**：瀏覽器擋了自動播放，在那個視窗點一下就好。
- **這首播不出來**：上傳者關閉了嵌入，或影片被下架。按 `N` 換下一首，或在歌單把它停用。
- **後台顯示「尚未連到大螢幕」**：兩個視窗要在同一個瀏覽器、同一個網址開（都用線上版，或都用 `localhost:8765`）。
- **音樂停的時間忽然不準**：大螢幕視窗要一直留在電視上，不要縮小，也不要被別的視窗完全蓋住；瀏覽器會讓看不到的視窗變慢。
- **用 Safari 或其他瀏覽器**：這個遊戲只在 Google Chrome 測試過。其他瀏覽器換歌時可能要到電視上再點一下才有聲音。
- **Mac 按 `F` 之後自己的螢幕變黑**：在「系統設定」搜尋「空間」，打開「顯示器有獨立的空間」，登出再登入。
- **電視把畫面邊緣切掉**：用電視遙控器把畫面比例改成「原尺寸」或「Just Scan」。
- **螢幕休眠**：遊戲開始後，大螢幕會要求電腦不要讓螢幕休眠。還是建議插著電源。

## 來源 / Credits

- 玩法參考開源專案 [GuessSong](https://github.com/Waynting/GuessSong)（MIT）。這裡的程式是另外寫的，改用 YouTube 播放並加上歌詞題。
- 歌詞：[LRCLIB](https://lrclib.net)。簡繁轉換：[opencc-js](https://github.com/nk2028/opencc-js)（MIT，放在 `vendor/`）。
