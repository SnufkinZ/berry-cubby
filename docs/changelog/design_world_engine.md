# World Engine Changelog

Source: [design_world_engine.md](../ui/design_world_engine.md)

## 0.7.1

- §5.5: what shows around a page has the page's own colour, not the room's.

## 0.7.0

- §5.3, §6: her home opens once the place in front is there; it waited for every dock place. A place still being made comes up softly. §7.1, §7.3: opening is judged by the place in front.
- §5.5: pages above her home are drawn before they are opened and slide in with what is on them; a kept page is seen at once only while everything it was made of is the same. §4.5: the control that opens one stays down meanwhile.
- §5.4: a wooden partition passes between two rooms and is out of sight at rest.
- §5.6: she stands in the light of the place behind her, and is never too dark to be seen.
- §5.8: images go at once when nothing shows them; when the phone is low on memory the kept pages go.
- §4.4: flicks add up, and turning round leads back.

## 0.6.0

- The engine draws the app: the dock rooms, and every subpage and sheet of a block room (§5.5). The prototype with its page, rooms, sounds and panel is gone; there is no switch back.
- §4.2: live parts, played changes, native fields, reveal and increased contrast over the still picture.
- §5.9: the live page remains for arranging, her builds, regions that scroll by themselves, suspended rooms, and pages a picture could not be made of.
- §5.1.1: a place knows which types of records it was read from, and other changes leave it alone. While it may be outdated it is hidden, for the eye, the finger and a screen reader alike. When the new page cannot be drawn the live page takes over; the old one does not come back.
- §5.3: pictures are kept on the device, without text, under what they were made of.
- §5.6: she can be carried, put back and pinned in her home.
- §5.7: the user chooses how far near and far part (medium at first) and whether the bar's drop stands out (it does at first).
- §7.1: the speed test measures the app itself, in the user's own rooms.
- §9 is gone: its changes are in the documents they concern.

## 0.5.0

- §5.3: her home opens in one piece: covered until every dock place has its picture, then it lights up from where she stands. The places outlive the page. Only what the light has reached can be pressed.
- §5.6: she walks through one continuous space, also under the finger, and is never out of view on her way. No more leap.
- §5.1, §5.2: every place gets its picture before pressed looks and layers. Images are drawn on the JS thread and only put together on the finger's.
- §4.5: a control darkens from the first moment it can be touched; only what is on the screen can be.
- §6: the first opening is the exception to "an animation never adds a wait", until pictures are kept on disk.
- §7.1, §7.3: the test measures the opening and names places that are missing; a place given up is not one shown.
- §7.6: the second results from the phone. §8: rooms that outlive the app are planned.

## 0.4.0

- §4.2: near and far part while the camera moves; at rest they are the still picture again.
- §4.4: the bar's drop stands out of the bar and dives to travel.
- §5.2: images are filled in strips, one a frame. What is begun is finished, and a place is ready when its last image is filled.
- §5.6: she moves with her place and comes along in one leap. She no longer fades on the way to Chat; she stays where she was.
- §7.1: the test counts only places that got to where they can be shown, compares near and far in one piece and parted, opens the page anew at the end, names what goes on during the longest stop, and does not count when the screen went dark.
- §7.6: the first results from a phone.

## 0.3.0

- The prototype is built (§7.6 lists what it leaves out): two places under one camera, kept pictures, pressed looks made ahead, touch on the UI thread.
- §4.3: the sun moves in steps of ten minutes, and the new light arrives in picture, text and pressed looks at once.
- §4.5: a touch is looked up on the page as it stands on a wide screen; a label moves one frame after its picture is drawn.
- §7.1: frames come from the system's record and are judged by the rate it allowed. The moment of an answer is worked out and marked so. Missing answers fail, and a test under load says nothing without the load.
- §7.4: 300 random changes in each test run.

## 0.2.0

- §4.1, §5.1.1: what is prepared is kept apart from one opening of a page. Outdated data and controls are never shown.
- §4.5: a control darkens at once and sinks after 40 ms; the sunk look is a picture made ahead through the full path.
- §5.1: preparing enters a lower lane of the engine's queue, turn by turn, and can be cancelled.
- §4.3, §7.4: reach of a piece, more products, and a random test of step-by-step against from-scratch.
- §5.6: she always comes along; a pin fixes her spot in a room and does not hold her there.
- §5.8, §7.3: peak memory, more tests, and parts judged one by one instead of the whole design withdrawn.

## 0.1.0

- First draft, for the author's review: kept and prepared places, products with declared inputs, the still picture, the camera, touch on the UI thread, and the prototype it has to pass.
