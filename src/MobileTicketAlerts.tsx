import { useEffect, useRef, useState } from "react"
import { Bell, BellOff, X } from "lucide-react"
import { installPlatform } from "./install-platform"
import {
  phoneChanges,
  type TicketAlert,
  type PhoneTicket,
} from "./mobile-ticket-events"
import {
  disableDevice,
  enableDevice,
  localAlert,
  phoneDevice,
  registerPhone,
  requestPhonePermission,
  testAlert,
} from "./phone-delivery"

const platform = installPlatform(
  navigator.userAgent,
  navigator.platform,
  navigator.maxTouchPoints,
)
export const onPhone =
  !window.mtDesktop && ["ios", "android", "installed"].includes(platform)
const needsInstall =
  platform === "ios" &&
  !window.matchMedia("(display-mode: standalone)").matches &&
  !(navigator as Navigator & { standalone?: boolean }).standalone
const needsUpdate = platform === "installed" && !window.MTTicketAlerts

type Props = {
  uid: string
  role: string
  ready: boolean
  tickets: PhoneTicket[]
  open: (id: string) => void
}
export default function MobileTicketAlerts({
  uid,
  role,
  ready,
  tickets,
  open,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const previous = useRef<PhoneTicket[] | null>(null)
  const muteKey = "mt-ticket-muted:" + uid
  const [muted, setMuted] = useState(
    () => localStorage.getItem(muteKey) === "1",
  )
  const [notice, setNotice] = useState<TicketAlert | null>(null)
  const [mode, setMode] = useState<"app" | "phone" | "push">("app")
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState("")
  const generation = useRef(0)

  async function connect(ask: boolean) {
    const attempt = ++generation.current
    setBusy(true)
    setHint("")
    try {
      if (ask && !(await requestPhonePermission())) {
        setMode("app")
        setHint(
          "Allow notifications for MT Helpdesk in your phone settings, then try again.",
        )
        return
      }
      if (attempt !== generation.current) return
      const binding = await enableDevice(uid)
      if (attempt !== generation.current) return
      setMuted(false)
      localStorage.removeItem(muteKey)
      setMode("phone")
      const connected = await registerPhone(uid, binding).catch(() => false)
      if (attempt !== generation.current) return
      if (connected) setMode("push")
      else
        setHint(
          "Background alerts aren’t connected. Check your connection or ask IT to finish phone setup.",
        )
    } catch {
      if (attempt === generation.current) {
        setMode("app")
        setHint(
          "Check notification permissions and reopen the latest version of Helpdesk.",
        )
      }
    } finally {
      if (attempt === generation.current) setBusy(false)
    }
  }

  useEffect(() => {
    let lastCheck = 0
    function refresh() {
      const saved = phoneDevice()
      if (
        !saved ||
        saved.uid !== uid ||
        document.hidden ||
        Date.now() - lastCheck < 3600000
      )
        return
      lastCheck = Date.now()
      void connect(false)
    }
    refresh()
    document.addEventListener("visibilitychange", refresh)
    return () => {
      generation.current++
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [uid])

  useEffect(() => {
    if (!ready) {
      previous.current = null
      return
    }
    const changes = phoneChanges(previous.current, tickets, uid, role)
    previous.current = tickets
    if (muted) return
    const version = generation.current
    for (const item of changes) {
      const saved = phoneDevice()
      if (!saved || saved.uid !== uid || mode === "app") {
        setNotice(item)
        continue
      }
      void localAlert(item, saved.binding)
        .catch(() => false)
        .then((delivered) => {
          if (!delivered && generation.current === version) setNotice(item)
        })
    }
  }, [ready, uid, role, tickets, muted, mode])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 12000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.data?.type === "mt-open-ticket" &&
        event.data.binding === phoneDevice()?.binding &&
        /^[a-zA-Z0-9_-]{1,120}$/.test(event.data.ticketId)
      )
        open(event.data.ticketId)
    }
    const tap = (event: Event) => {
      const id = (event as CustomEvent).detail
      if (/^[a-zA-Z0-9_-]{1,120}$/.test(id)) open(id)
    }
    window.addEventListener("mt-ticket-click", tap)
    navigator.serviceWorker?.addEventListener("message", receive)
    return () => {
      window.removeEventListener("mt-ticket-click", tap)
      navigator.serviceWorker?.removeEventListener("message", receive)
    }
  }, [open])

  async function toggleMute() {
    generation.current++
    setHint("")
    setNotice(null)
    setMode("app")
    setBusy(false)
    if (muted) {
      localStorage.removeItem(muteKey)
      setMuted(false)
      return
    }
    localStorage.setItem(muteKey, "1")
    setMuted(true)
    await disableDevice()
  }
  async function test() {
    setBusy(true)
    try {
      if (mode === "app") {
        dialog.current?.close()
        setNotice({
          title: "MT Helpdesk test",
          ticketId: "test",
          eventId: "test",
        })
        return
      }
      await testAlert(phoneDevice()?.binding || "", mode === "push")
      setHint("Test requested. Check your phone’s notifications.")
    } catch {
      setHint("Test failed. Check your connection and notification settings.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="icon-btn phone-bell"
        aria-label="Ticket notifications"
        title="Ticket notifications"
        onClick={() => dialog.current?.showModal()}
      >
        {muted ? <BellOff size={20} /> : <Bell size={20} />}
      </button>
      <dialog
        className="phone-settings"
        ref={dialog}
        aria-labelledby="phone-heading"
      >
        <div className="phone-row">
          <h2 id="phone-heading">Ticket notifications</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        <p aria-live="polite">
          {muted
            ? "Off on this device"
            : mode === "push"
              ? "On, including when Helpdesk is closed"
              : mode === "phone"
                ? "Phone alerts while Helpdesk is open"
                : "In-app alerts while Helpdesk is open"}
        </p>
        <p>
          Get alerts for tickets relevant to you. Ticket details stay inside
          Helpdesk.
        </p>
        {needsInstall ? (
          <p>
            In Safari, tap Share → Add to Home Screen. Open that app to allow
            phone alerts.
          </p>
        ) : needsUpdate ? (
          <p>Install the latest MT Helpdesk APK to enable phone alerts.</p>
        ) : (
          <button
            type="button"
            className="primary-btn"
            disabled={busy}
            onClick={() => void connect(true)}
          >
            {busy
              ? "Checking…"
              : mode === "push"
                ? "Refresh connection"
                : mode === "phone"
                  ? "Retry background setup"
                  : "Enable phone alerts"}
          </button>
        )}
        {!muted && (
          <button
            type="button"
            className="secondary-btn"
            disabled={busy}
            onClick={() => void test()}
          >
            {mode === "app" ? "Test in-app alert" : "Send test notification"}
          </button>
        )}
        <button
          type="button"
          className="text-btn"
          onClick={() => void toggleMute()}
        >
          {muted ? "Turn on in-app alerts" : "Turn off ticket alerts"}
        </button>
        {hint && <p role="status">{hint}</p>}
      </dialog>
      {notice &&
        !muted &&
        (notice.ticketId === "test" ||
          tickets.some((t) => t.id === notice.ticketId)) && (
          <div className="phone-toast phone-row" role="status">
            <Bell size={20} />
            <button
              type="button"
              onClick={() => {
                if (notice.ticketId !== "test") open(notice.ticketId)
                setNotice(null)
              }}
            >
              <strong>{notice.title}</strong>
              <span>
                {notice.ticketId === "test"
                  ? "In-app alerts are working."
                  : "Tap to open ticket"}
              </span>
            </button>
            <button
              type="button"
              aria-label="Dismiss alert"
              onClick={() => setNotice(null)}
            >
              <X size={19} />
            </button>
          </div>
        )}
    </>
  )
}
