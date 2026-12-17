# Sonoma AFA 2026, car 69: team pages

Reports, the 3D race viewer and the tables behind them, for the team.

## How to look at it

Open **https://svorkdal.github.io/jpl-afa-2026/** in any browser.  Nothing to install.  The pages ask search engines not
to list them, but anyone with the link can open them.

Offline: green **Code** button, **Download ZIP**, unzip, open `index.html`.  The 3D viewer then needs a small local web
server: in the unzipped folder run `python3 -m http.server 8000` and open <http://localhost:8000/>.

## What is here

| Folder | What |
|---|---|
| `race/` | Race report: pit time against the cars ahead, stint pace, pit visits, cautions, car health |
| `coaching/` | Driver notes, corner by corner |
| `traffic/` | Traffic, passing and cautions (passes, what a pass costs, what was behind each caution, flags and boards) |
| `viewer/` | 3D race viewer: both days, our car from GPS, cars from our video, the field from timing; cockpit mode plays the race video from YouTube |
| `ideal-line/` | Target lap from the car's own measured limits |
| `moments/` | Event viewer (the page from Buttonwillow): every notable moment on a timeline and the map, with the video and 10 Hz telemetry (speed, brake, steering, wheel speeds, rpm, throttle, gear) |
| `identify/` | Help identify cars and flags: how the naming works, three lists to answer, car book, database (`identify/db/`) |
| `lap-traffic/`, `flags/` | Detail pages |
| `data/` | The tables as CSV, listed in `data/README.md` |

## How to read it

- Everything read from telemetry and video is a notable moment (unconfirmed).  No contact, blocking or fault is claimed.
- Between timing-line crossings a car's place is presumed from its lap time, not measured.
- In the viewer, cars seen on video without a sure number are drawn grey; a number with `?` is right about 85 times in 100.
- `identify/` holds stills cut from our onboard video and nine 16-second clips at reduced size without sound, so the
  boxes can be shown on the picture.  Answers sent from that page arrive as issues named "Answers: ..." or as files.
- Not in this repository: the full Garmin and stream video files, the third-party 3D track model (the viewer shows an aerial
  photo instead), the logger's raw files, the heart-rate channels (the reports give heart rate per stint).

Built from the analysis project by `tools/site/build_site.py`; do not edit pages here by hand, they are overwritten.
