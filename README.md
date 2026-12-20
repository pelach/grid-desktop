# Grid Desktop

A high-performance desktop widget ecosystem and icon manager for GNOME Shell, powered by a screen-adaptive canvas grid and pure Clutter rendering.

### Core Architecture & Highlights

- **Modern 1x1 Logical Grid**: Redesigned from the ground up on a true 1x1 base unit. Offers selectable base cell sizes (Compact 68px, Standard 80px, Large 96px, HiDPI 112px) and fully configurable grid spacing (`grid-gap-size` from 4px to 32px) directly from Preferences.
- **Dynamic Grid Scaling**: Automatically adapts cell sizing and layout to any display resolution and aspect ratio — full native support for standard 16:9 displays and Ultrawide (21:9 / 32:9) monitors with seamless v2 layout migration.
- **Precision Alignment & Cleaner Drag-and-Drop**: Snap-to-grid placement with dynamic collision avoidance and interactive resizing across widget size tiers. Features a clean, color-coded drop placeholder without intrusive full-screen grid flashes. Optionally show the desktop while dragging widgets, then restore the previous window state when the drag ends.
- **Rubberband (Lasso) Multi-Selection**: Drag a macOS-inspired selection rectangle (lasso) across the desktop canvas to select, reposition, or batch-manage multiple desktop icons and widgets at once. By default, 1x1 widgets are eligible; enable **Select Widgets of Any Size** in Appearance settings to include larger widgets. Group moves preserve relative spatial layout and are rejected atomically if they would overlap or exceed canvas boundaries.
- **Pure Clutter Engine**: High-performance, lightweight rendering directly via Clutter without external CSS dependencies, built for GNOME 48, 49, 50, and 51.
- **Switchable Layout Profiles & D-Bus Automation API**: Create, clone, rename, and switch between multiple widget layout presets (such as *Work*, *Home*, or *Focus*) from Preferences or the desktop right-click context menu while preserving your desktop icons. Exposes a session D-Bus interface (`org.gnome.Shell.Extensions.GridDesktop` at `/org/gnome/Shell/Extensions/GridDesktop`) with `SetProfile`, `GetActiveProfile`, `GetProfiles`, and `ProfileChanged` for external automation tools like [G-Flow](https://github.com/pelach/g-flow).
- **macOS-Inspired Desktop Icon Manager & File Operations**:
  - Native desktop icons snapped cleanly to the 1x1 grid with customizable alignment (Left / Right) and layout flow (Vertical / Horizontal).
  - Proportional icon scaling and typography tied directly to the active grid cell size.
  - Multi-line label wrapping (`Pango.WrapMode.WORD_CHAR`) with subtle contrast-enhancing text shadows for readability on any wallpaper.
  - **Quick Preview with GNOME Sushi**: Press Spacebar on any selected file or folder for instant file preview.
  - **File Operations**: Seamless file management with dedicated **Move to...** and **Copy to...** dialogs, trash handling, and batch clipboard operations.
  - **Comprehensive Context Menu**: Native right-click menus for desktop icons, selection groups, and the empty canvas with **Paste to Desktop**, auto-layout reorganization, and quick toggles.
  - **macOS-Style Color Tags**: Assign multiple color-coded tags to desktop files and folders with live synchronization to Nautilus emblems and sidebar filter views (requires optional Nautilus extension setup below).
  - Quick shortcuts for Home folder, Trash, mounted drives, and network shares.
  
---

### Widgets & Customization Options

#### Media & Imagery
*Dynamic desktop media playback controls, turntable animations, and visual display tiles.*

| Music Player (Wide) | Music Player (Vinyl Turntable) | Lyrics |
| :---: | :---: | :---: |
| ![Music Player Wide](assets/screenshot/music_wide.png) | ![Music Player Vinyl](assets/screenshot/music_vinyl.png) | ![Lyrics](assets/screenshot/lyrics.png) |

| Audio Spectrum | Audio Mixer |
| :---: | :---: |
| ![Audio Spectrum](assets/screenshot/audio_spectrum.png) | ![Audio Mixer](assets/screenshot/volume-controll.png) |

- **Music Player**: Compact media player featuring album artwork, track details, and playback controls. Features a vintage vinyl turntable view with an animated tonearm synchronized to track playback and seeking, alongside a real-time fluid audio spectrum visualizer (CAVA / 16-Bar Equalizer).
- **Music Player (Wide)**: Expanded horizontal layout displaying album artwork alongside track info, artist details, and playback controls. Automatically adapts its background accent to match the active album artwork palette.
- **Image / GIF**: Displays static images or animated GIFs directly on the desktop grid, with support for custom image captions.
- **Image Slideshow**: Cycles smoothly through local images from a selected folder using crossfade transitions, with support for captions.
- **Lyrics**: Synchronized real-time song lyrics for currently playing media.
- **Audio Spectrum**: Standalone real-time audio visualizer bar displaying fluid frequency spectrum bars for desktop media playback with smooth idle falloff animations.
- **Audio Mixer**: Per-app volume mixer with master audio output control.
---

#### Weather & Sun
*Comprehensive Open-Meteo powered weather tracking with dynamic visuals and modular metrics.*

| Weather Forecast & Standard Views | Moon & Solar Schedule |
| :---: | :---: |
| ![Weather Overview](assets/screenshot/weather_overview.png) | ![Moon & Solar Schedule](assets/screenshot/moon_solar.png) |

| Weather Modular Glance Cards |
| :---: |
| ![Weather Cards](assets/screenshot/weather_cards.png) |

- **Weather Standard / Minimal / Forecast**: Comprehensive current weather and extended multi-day forecasts with live atmospheric overlay backgrounds and dynamic temperature bars.
- **Solar Schedule & Moon**: Real-time daylight progression curve, sunrise/sunset times, and lunar illumination phase tracking.
- **Weather Cards**: Standalone glance cards for UV Index, Humidity, AQI, Wind Speed, Pressure, Feels Like, Wind Gusts, Dew Point, and Cloud Cover with sparkline trend charts.

---

#### System Monitor & Hardware
*Comprehensive hardware telemetry, package tracking, and desktop power utilities.*

| Hardware Info | System Monitor | Memory Donut |
| :---: | :---: | :---: |
| ![Hardware Info](assets/screenshot/hardware_info.png) | ![System Monitor](assets/screenshot/system_monitor.png) | ![Memory Donut](assets/screenshot/memory-donut.png) |

| System Controls & Quick Toggles | System Telemetry & Compact Metrics |
| :---: | :---: |
| ![System Controls](assets/screenshot/system_controls.png) | ![System Metrics Compact](assets/screenshot/system_metrics_compact.png) |

| System Info Cards | Resource Wheel | Storage Bar |
| :---: | :---: | :---: |
| ![System Info Cards](assets/screenshot/system_info_cards.png) | ![Resource Wheel](assets/screenshot/resource_wheel.png) | ![Storage Bar](assets/screenshot/storage_bar.png) |

| Battery Status | Bluetooth Devices | Command Runner |
| :---: | :---: | :---: |
| ![Battery Status](assets/screenshot/battery_status.png) | ![Bluetooth Devices](assets/screenshot/bluetooth_devices.png) | ![Command Runner](assets/screenshot/command_runner.png) |


- **Hardware Info**: Complete system and hardware overview displaying CPU model, GPU architecture, total RAM, motherboard, and OS distribution details.
- **System Uptime & Updates**: Real-time system boot uptime tracking and pending package updates count (APT, DNF, Pacman, Flatpak).
- **System Dashboard & Monitor**: Comprehensive side-by-side graphs for CPU, RAM, disk throughput, and thermal metrics.
- **Storage Bar & Resource Wheel**: Circular telemetry and multi-category disk breakdown across system partitions.
- **Desktop Controls & Power**: Dedicated sliders for volume and display brightness, power mode profiles (Balanced, Performance, Saver), audio sink toggles, and session controls.
- **Command Runner**: Quick desktop execution panel for custom shell commands, system actions (e.g. drop caches), and terminal shortcuts with real-time status output.
- **Memory Donut**: Circular memory telemetry
---

#### Productivity, Files & Organization
*Desktop workflow, task management, file quick-look, and productivity enhancement tools.*

| Folder Preview | Tasks & Checklists |
| :---: | :---: |
| ![Folder Preview](assets/screenshot/folder_preview.png) | ![Tasks](assets/screenshot/tasks.png) |

| Pomodoro Focus | Pomodoro Timer |
| :---: | :---: |
| ![Pomodoro Focus](assets/screenshot/pomodoro_focus.png) | ![Pomodoro Timer](assets/screenshot/pomodoro_timer.png) |

| App Launcher, Mail & Clipboard | Quick Notes |
| :---: | :---: |
| ![Launcher Mail Clipboard](assets/screenshot/launcher_mail_clipboard.png) | ![Quick Notes](assets/screenshot/quick_notes.png) |

- **Folder Preview**: Interactive desktop directory viewer for quick desktop file browsing and direct launching.
- **Pomodoro Timer & Focus**: Circular countdown tracker and compact horizontal focus modes with cycle completion stats.
- **Tasks & Quick Notes**: Inline markdown sticky scratchpads and to-do lists with checkbox completion and Google Tasks sync (via GNOME Online Accounts).
- **Clipboard History, Mail & App Launcher**: Fast clipboard snippet reuse, unread email counter across GNOME Online Accounts, and a compact application launcher dock.
- **Translator**: Compact, zero-dependency translation widget with auto-detect, quick language switching, debounced translation, and one-click clipboard copy.

---

#### Time & Calendar
*Precision desktop timekeeping, global clocks, countdowns, and schedule trackers.*

| Analog Clock Skins | World Analog Clock |
| :---: | :---: |
| ![Analog Clock Skins](assets/screenshot/analog_clock_skins.png) | ![World Analog Clock](assets/screenshot/world_analog_clock.png) |

| Time & Date (Digital) | World Clock | Binary Time |
| :---: | :---: | :---: |
| ![Time Date](assets/screenshot/time_date.png) | ![World Clock](assets/screenshot/world_clock.png) | ![Binary Time](assets/screenshot/binary_time.png) |

| Calendar (Day View) | Month Calendar | Tasks |
| :---: | :---: | :---: |
| ![Calendar](assets/screenshot/calendar.png) | ![Month Calendar](assets/screenshot/month_calendar.png) | ![Tasks](assets/screenshot/calendar_tasks.png) |

| Timer | Countdown | Stopwatch |
| :---: | :---: | :---: |
| ![Timer](assets/screenshot/timer.png) | ![Countdown](assets/screenshot/countdown.png) | ![Stopwatch](assets/screenshot/stopwatch.png) |

| Calendar Tasks | Calendar Weather | Dual Clock |
| :---: | :---: | :---: |
| ![Calendar Tasks](assets/screenshot/calendar_task.png) | ![Calendar Weather](assets/screenshot/calendar_weather.png) | ![Dual Clock](assets/screenshot/dual_clock.png) |

- **Analog Clock Skins**: Multiple built-in faces (Basic, Rolex, Sensa) with smooth sweeping second hand and floating canvas mode.
- **World Clocks**: Multi-timezone digital and quad-analog dial displays.
- **Calendars & Agenda**: Standalone day calendar, compact month grid, and aggregated daily calendar tasks.
- **Time Tracking Tools**: Standard countdown gauges, stopwatch counters, and BCD binary clock rendering.
- **Calendar & Agenda (Tasks)**: Modern month grid paired with a daily agenda pane displaying current weather glance and daily name days / milestones.
- **Calendar Weather & Day Split**: Split view featuring an expanded daily date, live weather telemetry, and full-month interactive schedule grid.
- **Dual Clock**: Dual digital an analog clock for any selected global city.
---

#### Personal, Wellness & Tracking
*Habit formation, market tracking, daily wellness, and informational feeds.*

| Currency Tracker | Crypto Tracker |
| :---: | :---: |
| ![Currency Tracker](assets/screenshot/currency_tracker.png) | ![Crypto Tracker](assets/screenshot/crypto_tracker.png) |

| GitHub Activity | Watermind Hydration |
| :---: | :---: |
| ![GitHub Activity](assets/screenshot/github_activity.png) | ![Watermind](assets/screenshot/watermind.png) |

| Habit Tracker | Screen Time Monitor | Mood Logger |
| :---: | :---: | :---: |
| ![Habit Tracker](assets/screenshot/habit_tracker.png) | ![Screen Time](assets/screenshot/screen_time.png) | ![Mood Logger](assets/screenshot/mood_logger.png) |

| Today in History | Daily Quotes | RSS Headlines | LavaLamp |
| :---: | :---: | :---: | :---: |
| ![Today in History](assets/screenshot/today_in_history.png) | ![Quotes](assets/screenshot/quotes.png) | ![RSS Headlines](assets/screenshot/rss_headlines.png) | ![LavaLamp](assets/screenshot/lavalamp.png) |

| Steam Recent |
| :---: |
| ![Steam Recent](assets/screenshot/steam.png) |

- **Market Trackers**: Real-time fiat exchange rates (Frankfurter API) and cryptocurrency charts (CoinGecko API) with 24h/30d trend lines.
- **Wellness & Habits**: Smart 8-hour hydration tracker (Watermind), daily streaks logger, and emotional mood trends.
- **Activity & Feeds**: GitHub contribution heat map, active screen time analytics, daily historical milestones, news reader, and ambient decorative LavaLamp.
- **Steam Recent**: View Steam recent games
- **F1**: Follow the next Formula 1 race weekend with live countdown, session schedule, circuit map and driver standings.
- **Media Reminder**: Track your series progress across DVD, Blu-ray, and streaming by season, disc, and episode.
- **G-Flow**: Live-synced quick-run cards and list view for automation rules pinned from [G-Flow](https://github.com/pelach/g-flow) with custom card colors and icons, plus bidirectional layout profile switching over session D-Bus.

---

## Compatibility

- **GNOME Shell:** 48, 49, 50, 51 
- **Display Server:** Wayland (recommended) & X11

---

## Manual Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/pelach/grid-desktop.git
   cd grid-desktop
   ```

2. **Install to GNOME Extensions directory:**
   ```bash
   mkdir -p ~/.local/share/gnome-shell/extensions/grid-desktop@pelach.github.com
   cp -r * ~/.local/share/gnome-shell/extensions/grid-desktop@pelach.github.com/
   ```

3. **Compile GSettings schemas:**
   ```bash
   glib-compile-schemas ~/.local/share/gnome-shell/extensions/grid-desktop@pelach.github.com/schemas/
   ```

4. **Restart GNOME Shell:**
   - **X11:** Press `Alt + F2`, type `r`, and press `Enter`.
   - **Wayland:** Log out and log back in.

5. **Enable the extension:**
   ```bash
   gnome-extensions enable grid-desktop@pelach.github.com
   ```

## Optional: Nautilus Color Tags Integration

To enable color tag emblems, right-click tag menus, and live sidebar tag filtering inside Nautilus (Files):

1. **Install the `nautilus-python` bindings** for your distribution:
   - **Debian / Ubuntu:** `sudo apt install python3-nautilus`
   - **Fedora:** `sudo dnf install nautilus-python`
   - **Arch:** `sudo pacman -S python-nautilus`

2. **Copy the extension script:**
   ```bash
   mkdir -p ~/.local/share/nautilus-python/extensions
   cp grid_desktop_tags.py ~/.local/share/nautilus-python/extensions/
   ```

3. **Restart Nautilus:**
   ```bash
   nautilus -q
   ```
---

## Development and Debugging

To monitor extension logs in real-time:
```bash
journalctl -f -o cat /usr/bin/gnome-shell | grep -E "grid-desktop|DesktopGrid"
```

To recompile schemas locally during development:
```bash
glib-compile-schemas schemas/
```
To switch or query layout profiles from the terminal or scripts via D-Bus:
```bash
gdbus call --session \
  --dest org.gnome.Shell \
  --object-path /org/gnome/Shell/Extensions/GridDesktop \
  --method org.gnome.Shell.Extensions.GridDesktop.SetProfile "work"
```

---

## Acknowledgments
Based on the original Gridgets extension by rebatnaath.  
Refactored, enhanced, and maintained by András Pelach (with development assistance from Google Gemini).
Special thanks to **Andrea Dieni** ([@AD2076](https://github.com/AD2076)) for key contributions including drive management, selection rectangle, and group drag & drop.

## License
This project is licensed under the GPL-3.0 License.