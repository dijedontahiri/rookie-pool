# Phone cue

Open **Phone cue** on the ROOKIE title screen or in the match menu. Put the phone and computer on the same private Wi-Fi and scan the code. The controller opens on the phone. Tap **Return to game**. From the title screen you can then start either pool or snooker on the phone. [Play on this Mac](http://127.0.0.1:4176/)

For code entry, choose **Pair with a code** in the game. Type the displayed address in the phone browser, then enter the six digits. The main display carries the table picture. The phone shows your turn, the legal target and the controls for the stroke. **Continue on this screen** returns to the table with the pairing code still valid. **Cancel pairing** closes the invitation. A paused table offers **Resume play** on the phone. In **Play**, select the discipline and opponent. Use **More options** for the rest of the setup. **Start match** stays available once the table is ready. **Profile** supports the phone keyboard for player names and country search. If the game window is hidden, bring it back on screen first. The touch controller works on ordinary local Wi-Fi. Phone-camera capture uses a trusted connection or the installed iPhone companion. **Computer camera** captures motion from the host webcam.

## TV picture and sound

Open **TV mode → TV display** on the computer. Open the displayed address on a TV browser or a second computer on the same Wi-Fi. Enter the TV code, choose **Share game** on the computer and select the game tab in the browser. Game effects and commentary move to the TV when it starts playing with an audio track. Muting the TV keeps that choice in effect. For HDMI or an extended AirPlay display, use the Mac app’s display chooser to move its fullscreen window.

If TV playback pauses, the computer plays the sound. Choose **Resume playback** on the TV to send the sound back. If the TV disconnects, open **TV mode** on the computer and enter the new code on the receiver. For a TV that has gone to sleep, **Disconnect TV** releases its pairing immediately. Your phone stays paired. Lift your thumb and start a new stroke after the picture returns. Choosing **Stop sharing** ends the capture. **Share game** starts it again on a connected receiver.

## Take a shot

| Control | Action |
| --- | --- |
| Touch | Swipe horizontally to aim. Roll the **Precision wheel** with a thumb for the final adjustment. Its end arrows nudge about 0.026°. The angle beside the wheel follows the actual table, including adjustments another person makes on the desktop. **Fine aim** also slows the large aiming pad. Open **Spin** to set tip contact on the white ball, adjust power and tap **Shoot**. **View** changes the camera on your own game screen. Compatible devices offer touch vibration in **Options**. Or pull up from **Shoot** and release to use the length of the draw. |
| Computer camera | Open **Options → Computer camera** on the phone and **Use computer camera** on the Mac. With the phone screen facing the webcam, slide sideways to aim. Hold the large stroke button, pull back and push forward. **Return to touch** closes this camera. |
| Phone rear camera | Select **Camera** and allow the rear camera. Point at the black-and-white square on the game screen. When the phone reads **Camera locked**, turn left or right to move the cue. |
| Motion stroke | Hold **Hold for a motion stroke**. Move the phone back towards yourself to build power, then forward towards the screen while still holding. Release early to cancel. Losing sight of the square cancels the stroke. |
| Longer turns | Hold **Hold to re-centre**, move your hand back to a comfortable angle and release. The cue keeps its heading while you reposition. Repeat to turn through a full circle. |
| From farther away | Tap **Larger target** on the phone or click the square on the game screen. Keep the whole square visible. |
| Rule choices | A compulsory placement, colour nomination or pocket call appears beside the turn status. The phone names the chosen ball and pocket, or the free ball and the ball it represents. **Table actions → Select target** opens the overhead table on the main screen. Selecting the target returns you to your stance. |
| Ball in hand | **Place white** shows the permitted area and four direction buttons. Follow the white on the main screen. **Place here** becomes available over a legal spot. **Cancel placement** exits where the referee allows it. |

Losing the connection, changing orientation, switching turns, or hiding the controller cancels an unfinished stroke. A new press is required when play resumes. If the desktop changes a highlighted pocket or ball while your thumb is down, lift and tap the desired choice again. The device using its camera reads the marker locally. Only control and tracking-status messages travel across Wi-Fi. The camera stops when you select **Touch**, leave the controller or put it in the background. Use **Options → Disconnect** to leave the table. Closing **Phone cue → End phone session** on the computer also closes both Wi-Fi listeners. A disconnected controller can rejoin for two minutes. Reopening pairing after that gives you a fresh code.

## Camera setup

**iPhone companion.** Open the Xcode project in `apps/ios-cue`, select your signing team and install the companion on your device. Choose **Scan table code** and grant camera and local network access when prompted.

**Same-Wi-Fi browser.** Scan normally for touch or computer-camera play. Both work on the original QR connection. The Mac asks for its own camera permission when you choose computer-camera play. Losing the marker, switching turns or releasing the stroke button cancels an unfinished movement.

**Rear camera in a phone browser.** A browser grants camera access only on a trusted connection. The controller checks first and displays **Open camera connection** when that route is ready. For manual setup, open **Camera → Set up the phone browser for camera play**. Compare the certificate's SHA-256 fingerprint on the phone with **Phone cue → Camera certificate** on the computer before enabling trust. Return to the controller, choose **Open camera connection**, tap **Camera** again and grant permission. Android's certificate menu varies by manufacturer. Browsers require a trusted connection for camera access. [Browser camera access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) · [Apple certificate trust](https://support.apple.com/en-us/102390)

The web game stays on this computer. Opening pairing temporarily serves the phone controls on the Mac's private network address. The browser's initial touch connection uses HTTP on that network. The direct phone rear-camera connection uses HTTPS and WSS. Opening the iPhone companion's own scanner goes directly to pinned WSS. The phone can play a private seat held by this computer during its turn. Spectators have read-only access. The Mac app can pair in offline practice with local Node installed, even when PostgreSQL is stopped.
