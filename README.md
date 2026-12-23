# Velair web control panel

A local browser panel for the Velair i10/i16 VSD SMART, based on the wall controller layout in manual N420881A (pp. 25–27) and alarm meanings on p. 29. Requires Node.js 20+; no packages to install.

```sh
cd velair-aircon
node server.mjs
```

Open <http://127.0.0.1:8080/>. Without a device address the panel runs in a clearly labeled demo mode that never contacts hardware. To preview an alarm, launch it with `VELAIR_DEMO_ALARM=E7 node server.mjs`.

To control your own unit, run the server on a computer that can reach the Wi-Fi module over the boat network:

```sh
VELAIR_HOST=192.168.1.50 node server.mjs
```

Replace the example address with your module's address. `PORT` changes the panel's listening port if needed. By default the server binds to loopback only. Do not expose the panel or module publicly; the [unofficial module API](https://github.com/JDaviso1/node-red-velair/blob/main/docs/velair-api.md) uses plain HTTP without authentication. The API notes are based on one i16 generation II with Wi-Fi firmware 20.0.0; other firmware may behave differently.

### Phones and other devices

The panel has no login: anyone who can reach it can change the AC. Only enable this on a network restricted to authorized users (or through a VPN such as Tailscale or WireGuard), never through router port forwarding.

```sh
BIND=0.0.0.0 VELAIR_HOST=192.168.1.50 PORT=8080 node server.mjs
```

The server prints the addresses it accepts: this computer's IP addresses, its hostname, and `<hostname>.local`. Open one of them from the phone, e.g. `http://192.168.1.20:8080/`. To use another name (such as a DNS name or a VPN hostname), list it with `ALLOWED_HOSTS=boat-pi.lan,boat-pi.tailnet.ts.net`. Requests using any other hostname are refused, so a malicious web page cannot reach the panel through DNS rebinding. If the computer's IP address changes, restart the server or use a fixed address or hostname.

To deploy, copy `server.mjs` and the `public/` folder to a computer on the boat network with Node.js 20+.

#### Add a Home Screen shortcut

Connect your phone to the boat Wi-Fi or authorized VPN, then open the panel using the server address above. Don't use `127.0.0.1` on your phone; it points to the phone itself.

**iPhone (Safari)**

1. Tap **Share** (under **More** in some Safari layouts), then scroll down and tap **Add to Home Screen**. If it isn't listed, look under **Edit Actions**.
2. Name the shortcut **Velair**, turn on **Open as Web App** if offered, and tap **Add**.

**Android (Chrome)**

1. Tap **More** (the three-dot menu), then **Install and create shortcut** > **Create shortcut**. On some versions, the first option is called **Add to Home screen**.
2. Name the shortcut **Velair** and tap **Add**. Confirm the placement if prompted.

Tap the **Velair** icon to open the panel. The shortcut doesn't work offline: the panel server must be running and reachable from your phone. If the server address changes, recreate the shortcut with the new address.

## Using the panel

- The LCD shows cabin temperature (**Current**) and target (**Set**) side by side. Tap **°F / °C** on the display to switch both between Fahrenheit and Celsius without changing device settings. Fahrenheit readings are rounded to the nearest degree. The unit accepts whole °C setpoints from 16–31 °C (about 61–88 °F); press **− / +** to adjust by one native 1 °C step (about 2 °F).
- Press **power** to start; hold it for two seconds to enter standby. Hold **heat/cool** or a **fan** key for two seconds. With the keyboard, hold Space or Enter on the focused key. **AUTO** is automatic fan speed, not an operating mode.
- Hover or keyboard-focus controls and indicators for help. On touchscreens, tap an indicator or either reading for details. Only active indicators are visible; their positions stay fixed. When an alarm is reported, its code appears next to the warning icon without replacing either temperature. The API's live alarm entry format is not confirmed: the panel recognizes plain codes and objects with a `code` field, and flags unfamiliar entries rather than assigning them a diagnosis.
- Idle dimming affects only the web panel. For hardware key lock, brightness configuration, and room-probe calibration, use the physical controller. Standby is not mains isolation.
- Open **Extra information** to see the unit's status, identification, network information, and other reported fields. Undocumented fields retain their device key and value; credentials are omitted.
- An acknowledged command is checked against a delayed status read. While in standby or while an alarm is reported, settings cannot be changed; switching off remains available. Only status, power, setpoint, heat/cool, and fan endpoints are used. Network setup, raw registers, scheduling, and other service endpoints are not exposed.

The **Extra information** table also shows the reported heating-disabled, cooling-disabled, and hotel mode flags. The [Innova status decoder](https://github.com/danielrivard/innova-controls/blob/96a5cb361f6120fe7062040672b897bd35f7a91a/innova_controls/innova_device.py) suggests meanings for `cm` (scheduling mode) and `kl` (keypad lock). The [Innova 2.0 rotation mapping](https://github.com/danielrivard/innova-controls/blob/96a5cb361f6120fe7062040672b897bd35f7a91a/innova_controls/twopointzero.py#L83-L88) identifies `fr` as flap rotation; its on/off values aren't verified on Velair, so the panel shows only the reported code. These fields are read-only and do not change panel behavior.

Run `node --test` here to verify the adapter against a simulated Wi-Fi module.

## Screenshots

### Portrait: active E7 alarm

<img src="./docs/screenshots/panel-portrait.png" width="390" alt="Velair demo panel in portrait orientation, with a red E7 warning icon beside the temperature display.">

### Landscape: Night fan tooltip

<img src="./docs/screenshots/panel-landscape.png" width="760" alt="Velair demo panel in landscape orientation, with a tooltip explaining that the crescent-moon Night button keeps the fan at minimum speed.">

### Alarm and cooling indicator tooltips

<img src="./docs/screenshots/tooltip-alarm.png" width="390" alt="E7 alarm tooltip instructing the user to check the wall display for F3 (high pressure) or F4 (low pressure).">

<img src="./docs/screenshots/tooltip-cooling.png" width="390" alt="Snowflake tooltip explaining that the cooling indicator shows demand, not confirmation that the compressor is running.">
