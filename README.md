# Sonoma AFA 2026, car 69: team pages

Reports, the 3D race viewer and the tables behind them, for the team.  Private: race data, please do not pass it on.

## How to look at it

1. Green **Code** button, **Download ZIP**, unzip.
2. Open `index.html`.  Every report page works straight from the folder.
3. The 3D viewer needs a small local web server (browsers do not load its data from a plain folder).  In the unzipped
   folder run `python3 -m http.server 8000` and open <http://localhost:8000/>.

## What is here

| Folder | What |
|---|---|
| `race/` | Race report: pit time against the cars ahead, stint pace, pit visits, cautions, car health |
| `coaching/` | Driver notes, corner by corner |
| `traffic/` | Traffic, passing and cautions (passes, what a pass costs, what was behind each caution, flags and boards) |
| `viewer/` | 3D race viewer: both days, our car from GPS, cars from our video, the field from timing; cockpit mode plays the race video from YouTube |
| `ideal-line/` | Target lap from the car's own measured limits |
| `lap-traffic/`, `flags/` | Detail pages |
| `data/` | The tables as CSV, listed in `data/README.md` |

## How to read it

- Everything read from telemetry and video is a notable moment (unconfirmed).  No contact, blocking or fault is claimed.
- Between timing-line crossings a car's place is presumed from its lap time, not measured.
- In the viewer, cars seen on video without a sure number are drawn grey; a number with `?` is right about 85 times in 100.
- Not in this repository: the Garmin and stream video files, the third-party 3D track model (the viewer shows an aerial
  photo instead), raw telemetry, heart-rate channels.

Built from the analysis project by `tools/site/build_site.py`; do not edit pages here by hand, they are overwritten.
