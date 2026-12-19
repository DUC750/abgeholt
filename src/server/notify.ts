/**
 * Meldung am Desktop mit den Bordmitteln des Systems, ohne Paket: notify-send (Linux), osascript (macOS),
 * eine Toast-Meldung über PowerShell (Windows). Fehlt das Werkzeug, bleibt es still; die App zeigt den Stand ohnehin.
 *
 * Titel und Text kommen auch aus Portalen und Rezepten (etwa Fehlermeldungen eines Abrufs). Sie stehen deshalb nie im
 * Skripttext, sondern gehen als Argumente (osascript, notify-send) bzw. Umgebungsvariablen (PowerShell) mit, sodass
 * keine Maskierung nötig ist (GHSA-qmj7-3p39-x7vm).
 */
import { spawn } from "node:child_process";

type Command = [command: string, args: string[], env?: Record<string, string>];

const MAC_SCRIPT = [
  "on run argv",
  "display notification (item 3 of argv) with title (item 2 of argv)",
  "end run",
];

const WINDOWS_SCRIPT = [
  "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null",
  "$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)",
  "$xml.GetElementsByTagName('text')[0].AppendChild($xml.CreateTextNode($env:ABGEHOLT_NOTIFY_TITLE)) > $null",
  "$xml.GetElementsByTagName('text')[1].AppendChild($xml.CreateTextNode($env:ABGEHOLT_NOTIFY_TEXT)) > $null",
  "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Abgeholt').Show([Windows.UI.Notifications.ToastNotification]::new($xml))",
].join("; ");

export function notificationCommand(
  title: string,
  text: string,
  platform = process.platform,
): Command {
  if (platform === "darwin") {
    // Das erste Argument ist fest, damit osascript Titel oder Text nie als eigene Option liest
    return ["osascript", [...MAC_SCRIPT.flatMap((line) => ["-e", line]), "abgeholt", title, text]];
  }
  if (platform === "win32") {
    return [
      "powershell",
      ["-NoProfile", "-WindowStyle", "Hidden", "-Command", WINDOWS_SCRIPT],
      { ABGEHOLT_NOTIFY_TITLE: title, ABGEHOLT_NOTIFY_TEXT: text },
    ];
  }
  return ["notify-send", ["--app-name=Abgeholt", "--", title, text]];
}

export function showNotification(title: string, text: string) {
  const [command, args, env] = notificationCommand(title, text);
  try {
    const child = spawn(command, args, {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
      env: env ? { ...process.env, ...env } : process.env,
    });
    child.on("error", () => {
      // Werkzeug fehlt: still bleiben
    });
    child.unref();
  } catch {
    // ebenso
  }
}
