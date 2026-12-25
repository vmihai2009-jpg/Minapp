# What's new in Minapp

## 1.9.99
- The Câtiva Mihai CD no longer loops from corner to corner. It wanders round the picture and hits a corner perfectly only once in a while, about every one to three minutes. The same goes for any logo while the chickens are on.

## 1.9.98
- Milkdrop runs smoother, above all with the chickens and the Câtiva Mihai CD on: they are now moved and faded by the graphics chip instead of being redrawn for every frame.
- On screens that refresh 120 times a second (MacBook Pro), Milkdrop now keeps to a steady 60 frames a second instead of trying for 120 and dropping frames.

## 1.9.97
- New: MENU > Milkdrop > Mihai puts Mihai's animated chickens on top of any Milkdrop look. One at a time, then all three next to each other; they change with every new look. Lines around their contours move with the music and fly off on every beat; the drawings stay as they are.
- When the logo hits a corner, the picture behind the chickens takes a new colour, washing in from that corner.
- New DVD logo look, Câtiva Mihai CD: a steadily spinning pixel CD like the one in the album panel, with CÂTIVA MIHAI printed round it. It bounces like the DVD logo and finds the corners more often.

## 1.9.96
- Copying a YouTube playlist to Spotify is much more accurate. Minapp now compares every word of the video's title and its channel with what Spotify offers, whatever way the uploader wrote it: "Artist - Song", "Song | Artist", Artist "Song", or only the song's name.
- When Spotify says it is busy, Minapp waits and goes on instead of counting the song as not found. If Spotify's daily limit is reached, it keeps what it found and tells you.
- The list of songs that were not found shows the closest one Spotify had.

## 1.9.95
- Copying a YouTube playlist to Spotify finds many more songs. With "ft." in the video's title Minapp lost the song's name and searched for the artist only ("Shakira - Shakira"). The same goes for adding one song to Spotify, copying to SoundCloud, and lyrics.
- Extended mixes, remixes and live versions are looked up as that version. Titles written as "Song - Artist" or without a dash are tried too, and a song by somebody else that is merely called like the artist is no longer used.

## 1.9.94
- YouTube playlists arrive in CrateDigger again. Minapp sent the songs without an artist, and CrateDigger skips those. The artist now comes from the video's title ("Artist - Song"), or else from its channel. This also goes for the CSV file and for sending one song.

## 1.9.93
- MENU has one Milkdrop row that opens to everything about Milkdrop: its window, settings, looks, DVD logo and projector.
- Right-click a song: "Add to playlist" (it was called Export). CrateDigger is written the same way everywhere.
- Minapp remembers which windows were open and how big the playlist was, also after an update or a skin reset.
- With the album panel open the player no longer moves a little to the left at every start.
- A slow answer from Spotify no longer empties the playlist.
- Windows: closing or updating Minapp while it jumps to a later song no longer leaves Spotify muted.
- The playlist no longer collapses to its smallest size when the player changes size or a panel opens.
- When a panel or a bigger size would push Minapp off the screen, it moves in, and goes back to where you put it once there is room. Very large sizes can still be taller than the screen.
- The desktop widgets show the right part of the player when the album panel is open, and the playlist comes back afterwards.
- Milkdrop on a computer without 3D graphics support gives a message instead of blanking the player.
- The playlist's bottom edge follows the mouse at every size, sizes like 0.75x no longer lose the last column, the SORT choices close when you click elsewhere, and played songs can be right-clicked.
- The YouTube window always opens inside the screen, without a menu bar. The YouTube Music window hides when you switch to another source. "YouTube link" opens one window, not several.
- Opening a panel while dragging Minapp no longer shrinks the playlist.
- Mac: select all, cut and undo work in text boxes, and Cmd+H hides Minapp.
- Windows: the equalizer is switched off for the rest of the computer at shutdown, and the tray icon is sharp on scaled screens.
- The sleep timer follows the clock, also when the computer slept.

## 1.9.92
- Long playlists are read to the end. YouTube account playlists stopped at 200 songs, Spotify lists at 1000 (500 when copying), without saying so. This goes for playing, downloading, copying and the CSV for CrateDigger.
- If Spotify or YouTube stops answering halfway, Minapp waits and tries again, and then tells you. It no longer makes a CSV with songs missing.
- A list that could not be loaded now says so, with a row to try again or sign in again, instead of looking like an empty playlist.
- Some followed Spotify playlists can only be read up to 100 songs: Minapp now tells you, and asks before exporting those.
- SHUFFLE ON / OFF messages were the wrong way round.
- Leaving a search before it answered no longer leaves the search folders stuck on "Searching...".
- Port playlist during a download now answers A DOWNLOAD IS RUNNING. Messages like ADDING... stay until the job is done.
- ADD names the playlist the song goes into, and opens LIBRARY when no playlist is picked yet.
- Copying a long list to YouTube tells you beforehand about Google's daily limit (about 190 songs on your account), and the report gives the real number that was saved. Copies that take more than an hour no longer lose their Spotify sign-in.
- Long SoundCloud mixes (over 10 minutes) keep their title and clock to the end.
- YouTube lists of more than about 1,170 videos play; they used to open an empty player.
- Mac: opening Minapp a second time while it runs can no longer undo the last update.
- Windows: MENU > Settings > Start with Windows shows its tick and can be switched off again.
- A first install no longer opens with the whole What's new history.

## 1.9.91
- NEW LOOK EVERY now keeps time with CHANGE ON A BEAT on: the look changes on the first beat after the set time, and at most 1.5 seconds late if no beat comes (it used to wait up to twice the time).
- Beats are picked up much better in music with a bass line that never stops.
- A VJ clip that doesn't start within 4 seconds is skipped instead of leaving the old picture up.
- The output window also keeps the look clock running, in case macOS slows the player window's timers.
- Milkdrop now writes a short diary of look changes to Minapp's log, so problems at a gig can be traced.

## 1.9.90
- Milkdrop no longer gets stuck on one look. A new look kept being started on top of the one still loading, so neither got shown.
- 12 Rave looks were taken out: one was blank, ten barely reacted to the music and one was too heavy and made the picture crawl. 24 good ones stay.
- A look that makes the picture stutter on your computer is skipped and left out until the next start.
- High SENSITIVITY (like 4X) no longer squashes loud music flat, so the looks keep reacting. Beat cuts, VJ clips and 3D scenes react to the music again.

## 1.9.88
- Dragging the playlist's bottom edge down makes the playlist taller again. It was being caught by the invisible "rescale the whole app" strip, so the whole player grew instead.
- The whole-app rescale is now only on the left and right edges (or MENU > Look > Size).
- Minapp goes back to normal size (1x) once, for anyone it had blown up.

## 1.9.87
- Fixed: Minapp's window could grow (when the playlist was made taller, a menu opened, or the equalizer was shown) but never shrink back, leaving a big empty area under the player. It now always fits what is shown. The invisible edges you drag to rescale were being measured as part of the content.

## 1.9.86
- The player window is back to how it worked in 1.9.70 (the version your playlists worked with), with all of Milkdrop kept: look sets (Windows XP, XP+, Rave, Rave+), VJ clips and transitions, the DVD logo with its look and scale, the projector window, Milkdrop settings and menus.
- Taken out again: "clicks pass through the empty space around the player" (1.9.74) and two right-click changes to the window (1.9.79, 1.9.83). They reached the Mac for the first time with 1.9.85 and broke the playlists there.

## 1.9.85
- Mac: updates since 1.9.77 only reached Minapp's background part; the player window kept loading its old screens and scripts. That is why the new Milkdrop rows (logo look and scale), the Milkdrop right-click menu, the Rave+ transitions and other window changes did not show up. The window now loads the updated files.

## 1.9.84
- DVD logo: changing its look or size now really shows. In the normal Milkdrop window every size used to come out the same small logo, and at that size the looks were hard to tell apart. There are now five sizes (TINY to HUGE), the pixel look is properly chunky, and NEON and VHS stand out more.
- Milkdrop settings: LOGO LOOK and LOGO SCALE rows with a live picture of the chosen logo. Changing either one also switches the logo on.
- Right-click the Milkdrop window for its own menu: next/previous look, the four look sets (Windows XP, XP+, Rave, Rave+), the DVD logo with its look and scale, the projector window, and the full Minapp menu underneath.
- Switching look set now shows a look from the new set straight away.
- RAVE+ starts on one of your clips, not on a 3D scene.
- Webamp's own 15-second cycling can no longer switch itself back on and wander outside the chosen look set.

## 1.9.83
- Fixed: right-clicking Minapp and then moving the mouse (after the menu closed) could drag the windows around until the next click. Right-clicks no longer reach the skin's own window dragging, and when a menu closes the lost mouse release is replayed.

## 1.9.82
- RAVE+ clips now change with a real VJ transition, a different one each time: white flash, zoom-blur, whip pan, glitch slices, spin-in, strobe cuts or a tunnel burst. The length follows BLEND in Milkdrop settings.
- The random order never picks the look that is already on screen, so the visuals always visibly change.

## 1.9.81
- The DVD logo's look is now also in the MENU: "DVD logo look" (Pixel, Classic, Neon, Chrome, VHS tape; Small, Medium, Large). Picking one turns the logo on. In Milkdrop settings, LOGO STYLE and LOGO SIZE are always shown now (before, only while the logo was on).

## 1.9.80
- Clicks now pass through the empty see-through space around Minapp (between the player, playlist, album panel and Milkdrop panel) to the apps behind it, on Mac and Windows. Only the visible windows catch clicks.
- Dragging the window can no longer stay "stuck" to the mouse: a drag now also ends by itself if the cursor stops for 4 seconds (the window can't otherwise see a lost mouse-release), and the same for resizing by an edge.

## 1.9.79
- Fixed: a right-click (or Ctrl+click on a Mac) on the player could leave Minapp stuck following the mouse. Right-click menus now stop any drag before they open, and a Ctrl+click never starts one.

## 1.9.78
- New look set RAVE+: plays your VJ video clips (the VJ loops folder) one after another with smooth cross-fades, and makes them react to the music: a flash and a small zoom punch on every kick, colours pushed by the bass, a slow colour drift and a red/cyan split on hard kicks. MENU > Milkdrop looks > Rave+, or LOOK SET in Milkdrop settings. The fade takes as long as BLEND. 3D scenes and clips in RAVE and XP+ now fade in and out too.
- The bouncing DVD logo is smaller and pixel style by default. Milkdrop settings has LOGO STYLE (PIXEL, CLASSIC, NEON, CHROME, VHS TAPE) and LOGO SIZE (SMALL, MEDIUM, LARGE).

## 1.9.77
- RAVE (and XP+) now also has live 3D scenes that move with the music: ALIEN TERRAIN (a fly-over of glowing mountains under planets), NEON CORRIDOR (a sci-fi tunnel with light strips) and CIRCUIT CITY (a neon circuit-board city). They show in the Milkdrop window and on the projector output, mixed in with the Rave looks.
- VJ video loops: put video clips (mp4, mov, webm) in the VJ loops folder and they join the RAVE looks, flashing on the kick. Milkdrop settings > VJ LOOPS opens the folder. Beeple's free VJ loops (Creative Commons, beeple-crap.com/vjloops) are a good start.

## 1.9.76
- Milkdrop now has two look sets. WINDOWS XP is the classic set you had before. RAVE is new: 35 tunnels, lasers, strobes, neon and kaleidoscope looks for a club night. There is also XP+, which mixes both. Choose a set in MENU > "Milkdrop looks", or in Milkdrop settings (LOOK SET). Rave looks come from the open-source butterchurn-presets collection (MIT licence, by Jordan Berg and the preset authors).
- New toggle: MENU > "Bouncing DVD logo on the visuals" (also a DVD LOGO line in Milkdrop settings). The logo drifts across the visuals like the old DVD screensaver, takes a new colour at every bounce and flashes when it hits a corner exactly. It shows in the Milkdrop window and in the full-screen output window for the projector.

## 1.9.75
- Mac: Minapp no longer asks for "record this computer's screen and audio" every time it opens. It now only listens to the system sound when macOS has already allowed it, and asks at most once, when you turn the visualizer on or pick system sound in Milkdrop settings. Without the permission the visualizer uses a generic beat. The Minapp menu shows "Visualizer: allow Minapp to hear the music…" with the steps (switch Minapp on under Screen & System Audio Recording, remove any old duplicate Minapp line, then reopen).

## 1.9.72
- Milkdrop for gigs. MENU > "Milkdrop settings…" opens a panel under the player. Click a line to change it (right-click or the mouse wheel goes back): what to LISTEN TO (AUTO, the WHOLE COMPUTER, so Rekordbox or any app moves the visuals, or ONE AUDIO INPUT such as a mixer, a controller's input or a virtual cable), SENSITIVITY, how often a NEW LOOK comes, RANDOM or IN ORDER, BLEND time (0 = hard cut), CHANGE ON A BEAT (switches on the next strong beat, like a drop), only your FAVOURITES, FRAME RATE, SHARPNESS, the look's name on screen, which SCREEN the output goes to and FULL SCREEN or WINDOW. The top line shows what Minapp hears.
- [OPEN OUTPUT] (or Ctrl/Cmd+Shift+V) opens the visuals full screen on a second screen or projector. In that window: Space = next look, Backspace = back, H = hold, B = blackout, L = love, X = never show again, F or double-click = full screen, Esc = close. From any app (Rekordbox in front): Ctrl+Alt+Shift+Right / Left = next / previous look, Ctrl+Alt+Shift+B = blackout.
- Milkdrop keeps moving while another app plays and Minapp itself is idle (KEEP GOING IDLE).
- Windows: if Rekordbox plays through an ASIO driver (a controller's own sound card), "Whole computer" may hear nothing; choose ONE AUDIO INPUT and pick the controller/mixer input or a virtual cable instead.

## 1.9.71
- Mac: updates no longer make macOS ask again for Screen & System Audio Recording (visualizer), sound and Spotify permissions. The cause: opening a newer Minapp.app made the launcher rebuild the player engine, and macOS treats a rebuilt engine as a new app. The launcher now leaves the engine alone and only refreshes Minapp's code next to it. If the engine ever has to be rebuilt, it is signed with a fixed identity (com.minapp.player) so macOS can still recognise it.
- Minapp also refreshes the small launcher script in Applications by itself after an update, so you do not need to reinstall the app by hand to get this fix. (If your player engine is a very old kind, it is rebuilt once and macOS asks one last time.)

## 1.9.70
- Delete a playlist: right-click it in the playlist window. A local playlist goes to the Trash / Recycle Bin (after a confirm, so you can get the files back). A list saved only inside Minapp (a copy or a pasted link) is removed from Minapp. Lists that live on your Spotify, YouTube or SoundCloud account are only hidden in Minapp, never deleted there; MENU > Export shows "Show hidden playlists again".
- Took by mistake? Right-click a playlist > "Take back from Crate Digger", or MENU > Export > CrateDigger > "Take back what I sent". This removes the files CrateDigger has not imported yet. Once CrateDigger has imported a list, only CrateDigger can remove it, and Minapp says so.
- Export the playlist that is playing right now (for example a YouTube playlist you are listening to): MENU > Export > CrateDigger > "Export the playlist that is playing now", or right-click a song > "Export playing playlist to Crate Digger".

## 1.9.69
- The older drop-down menu for a playlist (Copy to…, Download…) now also has "Export to Crate Digger", so it is the same everywhere. The green bar from 1.9.62 on already has it.

## 1.9.68
- Fixed the window getting stuck in "dragging" (following the mouse after you let go), mostly right after turning on Milkdrop or changing skins. Dragging now ends on any release, on losing focus, on a skin or Milkdrop rebuild, and as soon as the mouse is seen moving with no button held.

## 1.9.67
- Right-click a playlist: "Export to Crate Digger" is now its own line (it sends the playlist straight to CrateDigger when it is installed, or saves the CSV if not). It was only inside Port playlist before.

## 1.9.66
- Mac: the new right-click bars (playlist options with Crate Digger, and the song Export / Download bar) now stay open on a Mac. A Mac raises the right-click as the button goes down (Windows as it comes up), so the bar could be closed again straight away. A Ctrl+click is treated as a right-click too.

## 1.9.65
- Right-click a song (in the PLAYLIST tab or in a library list) for a small bar: Export > Spotify or YouTube > pick one of your playlists (Spotify also has Liked songs) adds that song; Download > YouTube or CrateDigger saves it or sends it to CrateDigger. A song from another service is looked up first; a loose match says "CHECK MATCH".

## 1.9.64
- Menu > Export > CrateDigger: "Send everything to CrateDigger…" hands every playlist (Spotify, YouTube, SoundCloud, local) straight to the CrateDigger app, which imports them on its own (CrateDigger 0.3.0 or newer). "Get CrateDigger" opens its download page. Right-click a playlist > Port playlist > Crate Digger now sends that playlist directly when CrateDigger is installed, otherwise it still saves the CSV.

## 1.9.63
- Crate Digger: "Generate CSV for Crate Digger" (and Port playlist > Crate Digger) now writes the exact layout Crate Digger imports (Track URI, Track Name, Album Name, Artist Name(s), Release Date, Duration). Spotify lists carry the track link and every artist, so Crate Digger can de-duplicate and search better.

## 1.9.62
- Simpler menus. The MENU button and the right-click menu now show about ten things instead of twenty-five. Source (Spotify / YouTube / YT Music / Local, YouTube link, show video, Open Spotify), Accounts (YouTube, SoundCloud, Spotify queue), Local library (download settings tucked into their own sub-menu), Look (album picture, lyrics, widget, size, pin on top), Sound (equalizer sound, visualizer, sleep timer) and Settings. Playlist, Equalizer, Milkdrop and Mini mode stay one click away.
- Right-click a playlist in the LIBRARY (left side) for a small bar in the skin's look: Download, Generate CSV for Crate Digger (saved in Documents > Minapp > Crate Digger), and Port playlist, which opens a second bar on hover: Spotify, YouTube, SoundCloud, Crate Digger. Replaces the old copy pop-up.
- Drag any edge of the player (left, right, top, bottom) to rescale the whole app in proportion. Menu > Look > Size still works.

## 1.9.61
- Mac: the player engine and its helper programs are now named Minapp (Activity Monitor showed "Electron" and "Electron Helper"). New or rebuilt engines get the names automatically, and an existing engine is renamed the next time Minapp is started from its launcher while closed. Tested on a copy of the engine on the Mac; the signature is renewed, so macOS may ask once more for the visualizer permission.

## 1.9.60
- Right-clicking a playlist and choosing Copy now opens a drop-down menu with every option (copy to Spotify / YouTube / SoundCloud, download, and the experimental ones) instead of a dialog. If the experimental options are locked, the menu has "Unlock experimental options…" (code 1234).

## 1.9.59
- Experimental Spotify download: the report now marks every file whose source audio is under 192 kbps as LOW QUALITY.

## 1.9.58
- Experimental (personal use): right-click a Spotify playlist > Copy to… > "Download to this computer (experimental)". Each song is matched to its YouTube version (by artist, title and length) and saved (MP3 320 if that option is on). The report afterwards states the real quality of every file (source format and bitrate) so the "320" claim can be checked: it is a 320 file made from YouTube's own stream, so it holds no more detail than that stream.

## 1.9.57
- Copying playlists (Spotify, YouTube, SoundCloud) finds the right song far more often: every search result is scored on artist, title and length (live, karaoke, cover and remix versions lose to the real one), and several search wordings and a retry are tried before giving up.
- The list at the end now has a second section, "please check", for songs where a close but not certain match was used, next to the songs that could not be found.
- Experimental (personal use): menu > Experimental, code 1234. Then right-click a Spotify playlist > Copy to… > "A sorted copy on Spotify" sorts it by tempo, key (DJ wheel), energy or danceability into a new playlist. Not yet tested against a real account.

## 1.9.55
- SoundCloud: right-click a SoundCloud playlist (or Liked tracks) > "Download to this computer (best quality)" downloads it without having to play it first.

## 1.9.54
- Copying a playlist to SoundCloud: when SoundCloud's security check stops Minapp from creating the playlist on your account, the matched songs are saved as a playlist inside Minapp instead (under SOUNDCLOUD). It plays and downloads like any other, and you still get the list of songs that could not be found.

## 1.9.53
- SoundCloud: tracks that only come as Opus streams now play (they load fully first), and when a song truly has no playable stream the message lists the formats SoundCloud offered for it.

## 1.9.52
- SoundCloud: songs that SoundCloud only offers as a chopped-up stream (most DJ mixes and many tracks) now play: Minapp joins the pieces as they arrive. Playing begins after the first piece; seeking far ahead waits for that part to load.

## 1.9.51
- SoundCloud songs that cannot start now say why (preview-only, region-locked, refused stream) instead of staying silent, retry once with a fresh stream address, and SoundCloud menu > Test connection also checks that a stream can be read.

## 1.9.50
- Copying a playlist to SoundCloud: SoundCloud asks for a "prove you are human" check before creating a playlist. Minapp now shows that check in a small window; solve it once and the copy carries on by itself.

## 1.9.49
- SoundCloud: playlists are made the way SoundCloud's own website makes them, errors now name the exact step and SoundCloud's answer, and SoundCloud menu > Test connection checks each step.

## 1.9.48
- SoundCloud: Minapp now talks to SoundCloud from inside a hidden real soundcloud.com page that carries your sign-in, so SoundCloud's bot filter no longer refuses its requests (copying a playlist to SoundCloud failed with "SoundCloud did not allow it"). A refusal is now told apart from an expired sign-in, and a refusal no longer signs you out.

## 1.9.47
- SoundCloud "Sign in with a token" now accepts SoundCloud's newer, longer tokens (it silently ignored them), and says so when what you pasted is not a token.

## 1.9.46
- SoundCloud sign-in no longer says "You have been blocked": Minapp now introduces itself to SoundCloud as the browser of your own computer (it said Mac on Windows). If the page still blocks you, SoundCloud menu > "Sign in with a token" signs you in with a token copied from your normal browser.

## 1.9.45
- SoundCloud is here. In the playlist panel a new SOUNDCLOUD folder lists your playlists and likes (sign in once from the folder or the SoundCloud menu), and you can paste any public playlist, album or profile link. Double-click to play, FIND searches SoundCloud.
- Right-click any playlist (Spotify, YouTube, SoundCloud) to copy it to either of the other two services.
- The record button on a playing SoundCloud list downloads it at the best quality SoundCloud has: the original uploaded file (WAV, FLAC, AIFF...) when the artist allows downloads, otherwise SoundCloud's own stream (about 128 kbps, 256 kbps with Go+). Files are kept as they are, never re-encoded. Downloading again only fetches new songs.
- After every copy between services and after every download you now get a list of the songs that could not be found or saved, with the reason (and, for SoundCloud downloads, which quality each song got). The full list is also saved as a text file: menu > Local library > Open logs folder.

## 1.9.44
- The player no longer jitters while a fast download runs. Download progress now updates the player at most four times a second instead of dozens of times, and the window is only resized when its size really changes.

## 1.9.43
- Choose what the record button saves: menu > Local library > Record button saves > The whole playlist, or Only the song that is playing. Single songs go into the Singles folder.

## 1.9.42
- Downloading a playlist you already downloaded now updates it: Minapp checks what is already in its folder, tells you how many songs are new, and fetches only those into the same folder. If nothing is new it says the playlist is up to date. This also works for playlists saved by older versions.

## 1.9.41
- Download speed: menu > Local library > Download speed has Slow, Normal and Fast. Normal (the default) is about twice as quick as before; Fast is quicker still. If YouTube asks Minapp to slow down, it switches to Slow by itself for the rest of that download, and carries on.

## 1.9.40
- Playlists opened from your YouTube account can now be downloaded with the record button, like a pasted link. Saved lists and search results can be downloaded too. Each one gets its own folder in the local library, named after the playlist.

## 1.9.39
- Mac: updates no longer make macOS ask for permissions again (controlling Spotify, the visualizer). Updates are now kept next to the player instead of inside it, so the player itself stays exactly as macOS approved it. Installing this version asks one last time.
- Spotify stays in the background when you pick a playlist, album or song. With Spotify connected, Minapp starts the music through your Spotify account instead of through the Spotify window.

## 1.9.38
- Mac: Minapp now runs natively on Apple chips (M1 and later). It was running in Intel compatibility mode, which made it slow and jumpy. About 20 seconds after you open this version it prepares the right engine (no download if it is already there) and offers to restart; say yes once.
- Mac: after that restart, macOS may ask again whether Minapp may control Spotify, and the visualizer may need allowing again under Screen & System Audio Recording.
- Mac: the MP3 converter for downloads is also the Apple chip version now.
- Fixed a visualizer error when the player window was closing, and made dragging the player lighter.

## 1.9.37
- The ARTIST page no longer says "Could not reach Wikipedia" when only the last lookup fails: it shows the page it did find. Busy or briefly unavailable Wikipedia answers are retried once, and Minapp identifies itself to Wikipedia with a descriptive client name.

## 1.9.36
- In the ARTIST page, the singles and albums the text names (titles in quotes) are listed in white under "PLAY A SINGLE OR ALBUM". Click one and it plays straight away (Spotify: the album, or the song if no album has that name; YouTube: the best match).

## 1.9.35
- The playlist is written in the skin's own title font (the one the song title uses), so it looks like the rest of the player. Other skins bring their own letters.
- Rows sit a little closer together, so more songs fit on a page. The playing song is marked with a star.
- Titles in other alphabets keep ordinary letters.

## 1.9.34
- The moving bars in the playlist's small black window stay inside it (they were drawn too big and spilled over the frame).

## 1.9.33
- Minapp is quick again. A hidden YouTube Music page was being kept running in the background all the time, which slowed everything down (search included). It is now only opened while the YT MUSIC folder is open, and closed again after a minute.
- YouTube search answers in about a second (it reads YouTube's own results page; the old, slow way is kept as a backup and gives up after 20 seconds, so it can no longer load forever).

## 1.9.32
- The library loads right away again. Spotify, YouTube and local playlists no longer wait for YouTube Music to answer (that could take 20 seconds or more); YT Music fills in on its own when it is ready.

## 1.9.31
- Moving Minapp no longer glitches: you can now grab the playlist's or the equalizer's title bar as well as the player's, and the whole of Minapp follows smoothly.
- Long YouTube lists (100+ songs) saved in Minapp now show in the queue and play. They are handed to the player in blocks of 150 songs.

## 1.9.30
- The album picture is back to its normal size. Drag its bottom-right corner outwards for the double size, inwards for the normal one.
- A small arrow marks the playing song, and the PLAYLIST tab opens on it.
- Cmd+F (Ctrl+F on Windows) opens FIND. With the pointer over the list, the up / down keys move through the songs and Enter plays.
- LIBRARY opens on the playlist you had open last time. The end of each list shows how many songs it has.
- Double-click the playlist's title bar to roll it up into a bar (and again to bring it back).

## 1.9.29
- Fixed the double-size album picture covering the left side of the playlist. The playlist now sits beside the big picture (and runs under it only when the equalizer is open and there is room). The tabs also fit when the playlist is narrow.

## 1.9.28
- New PLAYLIST tab: what's playing, in order, like the classic playlist. Click a song to jump to it.
- The playlist opens much taller (about 14 rows). The small arrow at the end of the top bar hides the bottom buttons for even more room.
- No more blue fills: the row under the pointer and the picked one just turn white. Long titles slide along while you point at them.
- Drag the bottom edge of the playlist up or down to make it shorter or taller.
- The playlist timer shows the playing song's time.
- MENU opens Minapp's own menu in the skin's look (click MENU again, click outside or press Esc to close).

## 1.9.27
- The YouTube Music window no longer pops up by itself (it was being shown each time Minapp read your YT Music library).

## 1.9.26
- A thin bar on top of the playlist is always there: LIBRARY, LYRICS, ARTIST and ALBUM. Lyrics and artist/album info now show right inside the playlist (no separate INFO panel).
- With the album picture open, the playlist stretches all the way under it, so your libraries sit under the cassette. Roll the player up into a bar and the playlist goes back to its normal size.
- Playlist buttons: COPY is now ADD (puts the playing song into the playlist picked on the left). Copying a whole playlist moved to right-click and asks first. INFO is now MENU.
- The player's repeat button is a repeat button again.
- Clicking a song in Spotify Liked songs plays it.
- The YT Music folder now shows your real YT Music playlists and songs.

## 1.9.25
- The playlist window is back, now with your libraries inside: Spotify, YouTube, YT Music and local playlists on the left, their songs (or what's playing now) on the right. Double-click a playlist to play it all.
- Its buttons are now FIND, LIKE, COPY (copy a playlist between Spotify and YouTube / YT Music), SORT and INFO, drawn from your skin's own buttons.
- YT Music: your playlists and Liked music, played in YouTube Music.
- Spotify-made playlists (Daily Mix, Discover Weekly...): add them with "Add a Spotify-made playlist" by pasting their link.
- More songs in view, and the skin's scrollbar now scrolls the list.
- The INFO panel wears your skin's playlist frame.

## 1.9.24
- The PL button is now LIB: it opens and closes your Libraries (Spotify, YouTube and local playlists).
- INFO has a new QUEUE tab instead of the old playlist window, with FIND (type to filter, Enter plays, Esc closes), LIKE, SKIP, SORT (shuffle, A-Z, by artist, reverse) and LISTS.
- LIKE hearts a Spotify song, saves a YouTube song to a "Minapp likes" playlist, and copies a local song to "Liked". Right-click a queued song to hide it.
- Libraries: the magnifier on a playlist searches the songs inside it.
- The panels take the player's colour from each skin, and the letters sit cleanly on it. Switching skins now updates the INFO and LIB buttons too.

## 1.9.23
- Clicking a song in a Spotify search now plays it.
- Search: a long text scrolls so you always see what you type, and a SHOW drop-down filters Spotify results to songs, albums or artists.
- ALBUM tab: click any song in the list to play it.
- The title and clock no longer get stuck on an earlier song.
- The INFO button's word sits on the button's own surface, with no box behind it.

## 1.9.22
- LIBRARIES: the playlist panel now sits tucked under the album picture, level with the player, and opens into Spotify, YouTube and Local.
- Search: the magnifier next to each library searches it. Type, press Enter, click a result to play it (Spotify songs, albums and playlists; YouTube videos; your local songs).

## 1.9.21
- A playlist copied from Spotify to your YouTube account now shows once in the playlist panel, not twice.

## 1.9.20
- Copy a playlist between Spotify and YouTube: in the playlist panel, "Copy to YouTube" (under SPOTIFY) or "Copy to Spotify" (under YOUTUBE), then pick the playlist. Each song is looked up by name; the bar under the player shows the progress and can stop it.
- Playing a playlist no longer brings the Spotify window to the front.
- The cassette shows its edge while it turns over.

## 1.9.19
- ALBUM tab next to Lyrics and Artist: the album's songs (the playing one lit up), a short text about the album, and a button that plays the whole album on Spotify.
- Halfway through an album, the cassette turns over to side B and the record slides out of its sleeve, turns round and goes back in.
- About the artist finds the band more reliably when its name is also an ordinary word.

## 1.9.18
- Lyrics and About the artist: the repeat button is now INFO. It opens a panel under the player with the song's lyrics (the sung line lights up when the lyrics are timed) or a short text about the artist.
- Playlists under the album picture: Spotify, YouTube and local playlists in folders that open and close. Click one to play it.
- Shuffle now sticks on Windows: Minapp also sets it through your Spotify connection.
- New Record look, a double-size option and a choice of cover filters (Player > Album picture).
- The cassette's tape winds across as the song plays, and the label flips between side A and B.
- Sleep timer (Player > Sleep timer): pauses after 15 to 90 minutes or after this song. The clock counts down in the last minute.
- Local library > Get missing covers: finds the covers of songs downloaded before 1.9.16.
- New hotkeys: Ctrl+Alt+L likes the song, Ctrl+Alt+I opens lyrics.

## 1.9.17
- Tune-up. With no internet, Minapp no longer asks Spotify for the cover and the heart on every tick; it waits 30 seconds between tries.
- A web request that hangs (sleeping laptop, hotel Wi-Fi) now gives up after 15 seconds instead of freezing the queue or covers.
- Local playlists read each song's cover from disk once, not several times a second.
- The album panel's animations (cassette reels, spinning CD) do about half the work per frame.
- Small clean-ups from a full code check.

## 1.9.16
- Downloads now save each song's cover and album name next to it (MP3s also get the cover built in), so local playlists show the album panel too.
- Local songs without a saved cover say NO COVER straight away.

## 1.9.15
- New album picture filter, like an old GIF: each cover is reduced to its own 32 colours and shaded with fine dots (dithering) instead of blocky pixels.

## 1.9.14
- Cassette box: the album picture now fills the whole card, with the title over a darker band at the bottom.
- The title on the box tilts with the box, letter by letter, so every letter stays clean.

## 1.9.13
- The LOADING animation now also shows while Minapp is still waiting for the album picture's address (Spotify sends it a moment after the song), so the checkers are gone for good.
- If no picture arrives after 10 seconds, the panel says NO COVER instead.

## 1.9.12
- While the album picture loads, the panel shows LOADING with sliding stripes and counting dots instead of checkers.
- The album name is never bigger than the normal letter size; long names use up to three lines.

## 1.9.11
- Album panel restyled. The album name is in a small pixel font: white on the box and the CD, black on the cassette.
- The background takes the player's own colour with a hint of the album's, instead of flat black.
- The cassette box is drawn after a real clear plastic box, turned slightly so its side shows, with the album title under the cover.
- The cassette keeps its real proportions, with the title on a paper strip; the letters get bigger or smaller to fit the name.

## 1.9.10
- New album panel, drawn as pixel art to match the player, with the album's name underneath in the skin's own font. Three looks: a cassette box, a cassette whose reels turn while music plays, and a CD. Click the panel to switch, or use the menu, Album picture.
- Album picture, Spin the CD: the CD turns slowly in pixel steps while music plays (off by default, the cover then stays upright).
- The album name is read from Spotify on both Mac and Windows; YouTube shows the video title.

## 1.9.9
- The album picture now sits in a clear plastic case with the source's logo on top (Spotify or YouTube) and a little sound-wave under the cover that is different for every song.
- Second style: a cassette tape with the cover as its label and reels that turn while music plays. Click the picture to switch between the two; click the song title or timer to show or hide it.

## 1.9.8
- The album picture is sharper: 64 x 64 pixels instead of 16 x 16, with a lightly reduced palette.

## 1.9.7
- No more pop-up notifications from Windows (or the Mac notification center) for updates, likes or finished downloads. The light bulb, the red heart and the download bar show these inside the player. Song-change notifications stay off unless you turn them on under Settings.

## 1.9.6
- Windows: the album picture now comes from Windows' own media controls, where Spotify puts its cover. No login needed.
- Windows: the heart works. Windows does not tell Minapp which Spotify song is playing, so the heart asks Spotify itself (this needs the Spotify connection; the heart offers to set it up).

## 1.9.5
- Catching up after a long gap: the What's new pop-up now lists every version you missed (scroll it with the mouse wheel), including when you come from an old version that did not remember which one you had. The update question and the release page also show the full history, newest first.

## 1.9.4
- Heart button for Spotify: the eject button is now a heart. Click it (or the ADD button in the playlist window) to add the playing song to your Liked Songs; the heart turns red, click again to remove it. The first time, Minapp asks you to connect Spotify once more so it may change your Liked Songs. The menu is still on the O button and right-click.

## 1.9.3
- Spotify cover pictures are now found without any login, also when the Spotify app does not hand over its artwork address.
- The update light bulb now shows up soon after every new release: Minapp checks about every 30 minutes and whenever you bring the player to the front (not just once a day). The checks are tiny and quiet, and you get one notification per version.

## 1.9.2
- Album picture on a Mac now comes straight from the Spotify app, so it no longer needs the queue connection. Clicking the timer only shows or hides the picture and no longer flips the clock between elapsed and remaining time. A missing picture shows a visible grey checker.

## 1.9.1
- Album picture: click the song title or the timer to show a small pixelated picture of the album (Spotify) or the video thumbnail (YouTube) on the left of the player. Click the picture to hide it. Spotify pictures need the Spotify queue to be connected.

## 1.9.0
- Pick a Spotify playlist: press LIST in the playlist window to see your playlists (Liked songs, My playlists, Saved from others) in the skin's own font. Click one to play it.
- If Spotify was connected before, the list asks you to connect once more so Minapp may read your playlists.

## 1.8.9
- Faster and lighter: the visualizer is paced like the original Winamp, which halves its drawing work, and long YouTube playlists no longer resend their whole song list twice a second.
- Go back to an earlier version: Settings, Go back to an earlier version. Minapp keeps the last 3 versions from now on.

## 1.8.8
- The update light bulb now sits over the menu symbol in the top-left corner. Right-click still opens the menu.
- After an update, Minapp shows what's new (this list).

## 1.8.7
- A glowing light bulb appears in the top-left corner when a new version is ready. Click it to update.

## 1.8.6
- Pause and Stop on the download bar now really stop the download.
- New option in the Local library menu: save downloads as MP3 320, which plays in every DJ app. On by default.

## 1.8.5
- Test release for the in-app updater.

## 1.8.4
- Updating from inside the app now works on Windows while Minapp is running.

## 1.8.3
- While saving a YouTube link, a bar under the player shows which song is downloading, with Pause and Stop buttons in the skin's own style.

## 1.8.2
- Mac: the visualizer reacts to the music and Milkdrop runs smoother.
- Widget mode (small and large) and a macOS desktop widget.
- YouTube sign-in to play your own playlists, and an experimental YouTube Music source.

## 1.8.1
- Long YouTube playlists (500+ songs) save completely. When YouTube asks to slow down, Minapp waits and carries on.
- "Check for updates…" in the menu updates Minapp from GitHub.
