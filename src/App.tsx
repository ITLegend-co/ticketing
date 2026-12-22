import MobileTicketAlerts, { onPhone } from "./MobileTicketAlerts";
import { disableDevice, phoneDevice } from "./phone-delivery";
import { malaysiaInput, parseCalendarTime } from "./calendar";
import { useCalendarReminders } from "./use-calendar-reminders";
import { CalendarDays } from "lucide-react";
import ITCalendar from "./ITCalendar";
import { canUseCalendar } from "./calendar";
import LeaveHandover from "./LeaveHandover";
import { canReviewTicket } from "./leave";
import { useTicketCoverage } from "./use-ticket-coverage";
import { saveReply, bounded } from "./save-reply";
import { subscribeTicketSources } from "./ticket-sources";
import PendingPhotos from "./PendingPhotos";
import { retainPhotos, sendRetainedPhoto } from "./pending-photos";
import SavedRequests from "./SavedRequests";
import type { QueuedTicket } from "./outbox-core";
import { removeQueued } from "./outbox-store";
import { sendOnline } from "./send-online";
import { hasNativeOutbox, nativeSession, nativeEnqueue } from "./native-outbox";
import Outbox from "./Outbox";
import { saveQueued } from "./outbox-store";
import { validatePhotos } from "./ticket-submission";
import InstallApp from "./InstallApp";
import Reminders from "./Reminders";
import { useUpsReminders } from "./use-ups-reminders";
import { useDesktopNotifications } from "./use-desktop-notifications";
import { appendPhotos, hasClipboardPhotos, pastedPhotos } from "./paste-photos";
import { displayName } from "./display-name";
import DeviceMonitoring from "./DeviceMonitoring";
import { canViewMonitoring } from "./monitoring";
import ReportDownload from "./ReportDownload";
import { ClipboardEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";
import { EmailAuthProvider, onAuthStateChanged, reauthenticateWithCredential, signInWithEmailAndPassword, signOut, updatePassword } from "firebase/auth";
import { finishTemporaryPassword } from "./temporary-password";
import { equalTo, onValue, orderByChild, push, query, ref, remove, set, update } from "firebase/database";
import DriveAttachments from "./DriveAttachments";
import TicketPhotoPicker from "./TicketPhotoPicker";
import { driveReady, driveRequest, DrivePhoto, MAX_PHOTOS, uploadPhoto, sendUserWelcome, wakeTicketNotifications } from "./drive";
import { submitWithPhotos } from "./ticket-submission";
import { canUpdateTicket, isOperatorPath, isStaffRole, portalLink } from "./portal";
import { auth, database, firebaseConfig, generateTemporaryPassword, provisionUser, sendUserPasswordReset } from "./firebase";
import { Check, ChevronDown, CircleAlert, Clock3, Download, Filter, Headphones, LayoutDashboard, LogOut, Menu, Monitor, Plus, Search, ShieldCheck, Ticket, UserPlus, Users, X } from "lucide-react";

type Role = "Employee" | "IT Technician" | "IT Admin" | "Management";
type Status = "Open" | "In Progress" | "Pending" | "Resolved";
type Priority = "Unreviewed" | "Low" | "Medium" | "High" | "Critical";
type Profile = { id: string; name: string; email: string; role: Role; department: string; status: "Active" | "Suspended"; mustChangePassword?: boolean };
type TicketItem = {
  id: string; subject: string; description: string; category: string; priority: Priority; status: Status;
  location: string; impact: string; requesterId: string; requester: string; department: string;
  technicianId: string; technician: string; createdAt: number; updatedAt: number; updatedBy?: string;
  reviewedAt?: number; reviewedBy?: string; scheduledStart?: number; deadline?: number;
  updates?: Record<string, { text: string; author: string; authorId?: string; createdAt: number }>;
};
const operatorPortal = isOperatorPath(window.location.pathname);
const statuses: Status[] = ["Open", "In Progress", "Pending", "Resolved"];
const priorities: Priority[] = ["Low", "Medium", "High", "Critical"];
const adminRoles: Role[] = ["IT Admin", "IT Technician"];
const canWorkTickets = (role?: Role) => !!role && adminRoles.includes(role);
const displayDate = (value: number) => value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";
const initials = (name: string) => name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase();
const issueMessage = (error: unknown) => {
  const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
  if (code.includes("invalid-credential")) return "The email or password is incorrect.";
  if (code.toLowerCase().replace(/_/g, "-").includes("permission-denied")) return "Database permissions rejected this action. Ask the administrator to check the database rules.";
  if (code.includes("email-already-in-use")) return "An account already exists for this email. Use Link existing account if it needs a helpdesk profile.";
  if (code.includes("invalid-email")) return "Enter a valid work email address.";
  if (code.includes("weak-password") || code.includes("password-does-not-meet-requirements")) return "The temporary password does not meet the password requirements. Use a longer password with upper and lowercase letters, numbers, and a symbol.";
  if (code.includes("too-many-requests")) return "Too many attempts. Wait a moment before trying again.";
  if (code.includes("network-request-failed")) return "Check your internet connection and try again.";
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
};


async function logout() {
  if (onPhone) await disableDevice().catch(()=>{});
  if (hasNativeOutbox()) await nativeSession("");
  await signOut(auth);
  window.mtCalendar?.sync("", []);
  window.MTCalendar?.postMessage(JSON.stringify({uid:"",notices:[]}));
}

function LoginScreen() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    try { await signInWithEmailAndPassword(auth, String(data.get("email")).trim(), String(data.get("password"))); }
    catch (caught) { setError(issueMessage(caught)); }
    finally { setBusy(false); }
  }
  async function reset(form: HTMLFormElement) {
    const email = String(new FormData(form).get("email")).trim();
    if (!email) { setError("Enter your email address first."); return; }
    try { await sendUserPasswordReset(email); setNotice("Password reset email sent."); setError(""); }
    catch (caught) { setError(issueMessage(caught)); }
  }
  return <main className="login-page"><section className="login-card">
    <div className="login-brand"><div className="brand-mark"><Headphones size={22} /></div><div><strong>Mountain Torq</strong><span>IT Helpdesk</span></div></div>
    <div className="login-copy"><h1>Welcome back</h1><p>{operatorPortal ? "Staff sign-in for IT operations." : "Sign in to submit and track your support requests."}</p></div>
    <form onSubmit={submit}>
      <label>Email address<input name="email" type="email" defaultValue={new URLSearchParams(window.location.search).get("email") || ""} autoComplete="username" required autoFocus placeholder="name@company.com" /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required placeholder="Enter your password" /></label>
      <button type="button" className="forgot-link" onClick={(event) => reset(event.currentTarget.form!)}>Forgot password?</button>
      {error && <div className="auth-message error"><CircleAlert size={15} />{error}</div>}
      {notice && <div className="auth-message success"><Check size={15} />{notice}</div>}
      <button className="primary-btn login-submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
    <InstallApp/>
    <nav className="helpdesk-info-links" aria-label="Helpdesk information">
      <a referrerPolicy="no-referrer" href={import.meta.env.BASE_URL + "home.html"}>About Helpdesk</a>
      <a referrerPolicy="no-referrer" href={import.meta.env.BASE_URL + "privacy.html"}>Privacy Policy</a>
      <a referrerPolicy="no-referrer" href={import.meta.env.BASE_URL + "terms.html"}>Terms of Service</a>
    </nav>
  </section></main>;
}


function TemporaryPasswordForm({ user }: { user: FirebaseUser }) {
  const submitting = useRef(false);
  const passwordChanged = useRef(false);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const current = String(data.get("currentPassword") || "");
    const next = String(data.get("newPassword") || "");
    const confirmation = String(data.get("confirmPassword") || "");
    submitting.current = true; setBusy(true); setError("");
    try {
      if (!navigator.onLine) throw new Error("Connect to the internet to update your password.");
      await finishTemporaryPassword({
        current, next, confirmation,
        alreadyChanged: passwordChanged.current,
        sessionIsCurrent: () => auth.currentUser?.uid === user.uid,
        reauthenticate: async () => {
          if (!user.email) throw new Error("No email is linked to this account. Contact IT Admin.");
          await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current));
        },
        change: () => updatePassword(user, next),
        onChanged: () => { passwordChanged.current = true; setChanged(true); form.reset(); },
        complete: async () => {
          const token = await bounded(user.getIdToken(true));
          if (auth.currentUser?.uid !== user.uid) throw new Error("Your session changed. Sign in again.");
          await sendOnline(`${firebaseConfig.databaseURL}/users/${user.uid}.json?auth=${encodeURIComponent(token)}`, {mustChangePassword: false}, navigator.onLine, fetch, "PATCH");
        },
      });
    } catch (caught) {
      const code = typeof caught === "object" && caught && "code" in caught ? String(caught.code) : "";
      setError(passwordChanged.current
        ? "Your new password was saved, but setup is not confirmed. Retry Finish setup or sign in again with your new password."
        : code.includes("wrong-password") || code.includes("invalid-credential")
          ? "The current password is incorrect. Enter the password you last used to sign in."
          : code.includes("requires-recent-login") || code.includes("user-token-expired") || code.includes("user-disabled")
            ? "Please sign out and sign in again, then try changing your password."
            : issueMessage(caught));
    } finally { submitting.current = false; setBusy(false); }
  }
  return <main className="login-page">
    <form className="ticket-modal credential-modal password-change" onSubmit={submit}>
      <div className="credential-icon"><ShieldCheck size={28}/></div>
      <h2>{changed ? "Finish password setup" : "Choose a new password"}</h2>
      <p>{changed ? "Your password has been updated. Complete your account setup to continue." : "Confirm your current (temporary) password before choosing a new one."}</p>
      {!changed && <>
        <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required autoFocus disabled={busy}/></label>
        <label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength={8} required disabled={busy}/></label>
        <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} required disabled={busy}/></label>
      </>}
      {error && <div className="auth-message error" role="alert"><CircleAlert size={15}/>{error}</div>}
      <div className="password-actions">
        <button className="primary-btn" type="submit" disabled={busy}>{busy ? "Updating…" : changed ? "Finish setup" : "Update password"}</button>
        <button className="secondary-btn" type="button" disabled={busy} onClick={() => { logout().catch(caught => setError(issueMessage(caught))); }}><LogOut size={15} aria-hidden="true"/>Sign out</button>
      </div>
    </form>
  </main>;
}

export default function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const { backup, coverage } = useTicketCoverage(user?.uid || "", profile?.role || "", profile?.status === "Active");
  // The authenticated profile selects the workspace on every device and entry URL.
  // Firebase rules continue to authorize each read and write.
  const operatorPortal = profile?.status === "Active" && isStaffRole(profile.role);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [offlineProfile, setOfflineProfile] = useState(false);
  const [users, setUsers] = useState<Profile[]>([]);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(true);
  const ticketsReady = useRef(false);
  useDesktopNotifications(user?.uid || "", backup ? "Ticket Backup" : profile?.role || "", !!user && profile?.status === "Active", !ticketsLoading && ticketsReady.current, tickets);
  useUpsReminders(user?.uid || "", profile?.status === "Active", !authLoading && !profileLoading);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState<"Dashboard" | "Tickets" | "Users" | "Device Monitoring" | "UPS Reminders" | "Leave & Handover" | "IT Calendar">(operatorPortal ? "Dashboard" : "Tickets");
  const calendarReminder = useCalendarReminders(user?.uid || "", profile?.role || "", profile?.status === "Active", !authLoading && !profileLoading);
  useEffect(() => window.mtCalendar?.onOpen(() => { if (operatorPortal && canUseCalendar(profile?.role || "")) { setPage("IT Calendar"); setSelected(null); } }), [operatorPortal, profile?.role]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [ticketPhotos, setTicketPhotos] = useState<File[]>([]);
  const [createError, setCreateError] = useState("");
  const [submitProgress, setSubmitProgress] = useState("");
  const [photoWarning, setPhotoWarning] = useState<{ id: string; message: string } | null>(null);
  const ticketSubmitting = useRef(false);
  const [restored, setRestored] = useState<QueuedTicket | null>(null);
  const pendingSubmission = useRef<{ id: string; ticket: Omit<TicketItem, "id"> } | null>(null);
  function pasteTicket(event: ClipboardEvent<HTMLFormElement>) {
    if (!hasClipboardPhotos(event.clipboardData)) return;
    event.preventDefault();
    if (ticketSubmitting.current || busy) return;
    if (!driveReady) { setCreateError("Photo uploads are currently unavailable."); return; }
    try {
      const files = pastedPhotos(event.clipboardData.items, event.clipboardData.files);
      if (!files.length) throw new Error("Could not read the screenshot. Try Choose Files instead.");
      setTicketPhotos(appendPhotos(ticketPhotos, files)); setCreateError("");
    } catch (error) { setCreateError(issueMessage(error)); }
  }
  function closeCreate() {
    if (ticketSubmitting.current) return;
    setRestored(null); pendingSubmission.current = null;
    setCreateOpen(false); setTicketPhotos([]); setCreateError("");
  }
  const [userOpen, setUserOpen] = useState(false);
  const [userMode, setUserMode] = useState<"create" | "link">("create");
  const [userError, setUserError] = useState("");
  const [userBusy, setUserBusy] = useState(false);
  const userSubmitting = useRef(false);
  const [credentials, setCredentials] = useState<{ uid: string; email: string; password: string; role: Role } | null>(null);
  const [welcomeStatus, setWelcomeStatus] = useState("");
  const [welcomeSent, setWelcomeSent] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState("");
  const [selected, setSelected] = useState<TicketItem | null>(null);
  const [ticketDraft, setTicketDraft] = useState<Partial<TicketItem>>({});
  const pendingNote = useRef<{ ticketId: string; id: string; note: { text: string; author: string; authorId: string; createdAt: number }; fields: Partial<TicketItem>; canEdit: boolean } | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyPhotos, setReplyPhotos] = useState<File[]>([]);
  const [replyError, setReplyError] = useState("");
  const [replyProgress, setReplyProgress] = useState("");
  const [photoRevision, setPhotoRevision] = useState(0);
  useEffect(() => { pendingNote.current = null; setTicketDraft({}); setReplyDraft(""); setReplyPhotos([]); setReplyError(""); setReplyProgress(""); }, [selected?.id]);
  function pasteReply(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (!hasClipboardPhotos(event.clipboardData)) return;
    event.preventDefault();
    if (noteSubmitting.current) return;
    if (!driveReady) { setReplyError("Photo uploads are currently unavailable."); return; }
    try {
      const files = pastedPhotos(event.clipboardData.items, event.clipboardData.files);
      if (!files.length) throw new Error("Could not read the screenshot. Try Add photos instead.");
      setReplyPhotos(appendPhotos(replyPhotos, files)); setReplyError("");
    } catch (error) { setReplyError(issueMessage(error)); }
  }
  function closeTicket() {
    if (noteSubmitting.current) return;
    if ((Object.keys(ticketDraft).length || replyDraft.trim() || replyPhotos.length) && !window.confirm("Discard your unsent reply and ticket changes?")) return;
    setSelected(null);
  }
  const [linkedTicket, setLinkedTicket] = useState(() => new URLSearchParams(window.location.search).get("ticket"));
  const [linkError, setLinkError] = useState("");
  useEffect(() => window.mtDesktop?.onTicket(id => setLinkedTicket(id)), []);
  const [noteBusy, setNoteBusy] = useState(false);
  const noteSubmitting = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<TicketItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deletingTicket = useRef(false);
  const [deleteError, setDeleteError] = useState("");
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState("All priorities");
  const [statusFilter, setStatusFilter] = useState("All statuses");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const notify = (message: string) => { setToast(message); window.setTimeout(() => setToast(""), 4500); };

  useEffect(() => onAuthStateChanged(auth, (next) => {
    if (onPhone && phoneDevice()?.uid !== next?.uid) void disableDevice().catch(()=>{});
    if (!next && hasNativeOutbox()) void nativeSession("").catch(() => {});
    ticketsReady.current = false;
    setRestored(null); pendingSubmission.current = null;
    setUser(next); setProfile(null); setProfileLoading(!!next); setAuthLoading(false);
    setCredentials(null); setUserOpen(false); setUserError("");
    setSelected(null); setLinkError("");
    setDeleteTarget(null); setDeleteError("");
    setCreateOpen(false); setTicketPhotos([]); setCreateError(""); setPhotoWarning(null);
  }), []);
  useEffect(() => {
    if (!user) return;
    const key = `mt-offline-profile:${user.uid}`;
    let verified = false;
    setOfflineProfile(false);
    const fallback = () => {
      if (verified || window.mtDesktop) return;
      try {
        const saved = JSON.parse(localStorage.getItem(key) || "null");
        if (saved?.name && saved?.department) {
          // Local identity is only for composing drafts, never for authorizing access.
          setProfile({ id: user.uid, name: saved.name, department: saved.department, email: user.email || "", role: "Employee", status: "Active" });
          setOfflineProfile(true); setProfileLoading(false);
        }
      } catch {}
    };
    if (!navigator.onLine) fallback();
    const timer = window.setTimeout(fallback, 8000);
    const stop = onValue(ref(database, `users/${user.uid}`), snapshot => {
      verified = true; clearTimeout(timer); setOfflineProfile(false);
      const value = snapshot.exists() ? { id: user.uid, ...snapshot.val() } : null;
      if (onPhone && (value?.status !== "Active" || value.mustChangePassword)) void disableDevice().catch(()=>{});
      setProfile(value); setProfileLoading(false);
      try {
        if (value?.status === "Active") localStorage.setItem(key, JSON.stringify({ name: value.name, department: value.department }));
        else localStorage.removeItem(key);
      } catch {}
    }, error => {
      verified = true; clearTimeout(timer); setOfflineProfile(false);
      try { localStorage.removeItem(key); } catch {}
      setProfile(null); setProfileLoading(false); setLoadError(issueMessage(error));
    });
    return () => { clearTimeout(timer); stop(); };
  }, [user]);
  useEffect(() => {
    setPage(operatorPortal ? (canUseCalendar(profile?.role || "") && new URLSearchParams(window.location.search).has("calendar") ? "IT Calendar" : "Dashboard") : "Tickets");
  }, [user?.uid, operatorPortal, profile?.role]);

  useEffect(() => {
    if (!user || !profile || offlineProfile || profile.status !== "Active") { setTickets([]); setTicketsLoading(false); return; }
    ticketsReady.current = false;
    setTicketsLoading(true);
    if (operatorPortal && !isStaffRole(profile.role)) { setTickets([]); setTicketsLoading(false); return; }
    const own = query(ref(database, "tickets"), orderByChild("requesterId"), equalTo(user.uid));
    const sources = profile.role === "IT Technician"
      ? [own, query(ref(database, "tickets"), orderByChild("technicianId"), equalTo(user.uid)), ...(backup ? [query(ref(database, "tickets"), orderByChild("technicianId"), equalTo(""))] : [])]
      : [!operatorPortal || profile.role === "Employee" ? own : ref(database, "tickets")];
    return subscribeTicketSources(sources, onValue, (merged, ready) => {
      setTickets(Object.entries(merged).map(([id, item]) => ({ ...item as Omit<TicketItem, "id">, id })).sort((a,b) => b.createdAt-a.createdAt));
      ticketsReady.current = ready; setTicketsLoading(!ready); setLoadError("");
    }, error => { setTicketsLoading(false); setLoadError(issueMessage(error)); });
  }, [user, profile?.id, profile?.role, profile?.status, offlineProfile, backup]);
  useEffect(() => {
    if (!operatorPortal || !user || (profile?.role !== "IT Admin" && !backup)) { setUsers([]); return; }
    const sources = profile?.role === "IT Admin" ? [ref(database, "users")] : [query(ref(database,"users"),orderByChild("role"),equalTo("IT Technician")),query(ref(database,"users"),orderByChild("role"),equalTo("IT Admin"))];
    return subscribeTicketSources(sources, onValue, value => setUsers(Object.entries(value).map(([id,item])=>({...item as Omit<Profile,"id">,id}))), error => {setUsers([]);setLoadError(issueMessage(error));});
  }, [profile?.role, user?.uid, backup]);

  useEffect(() => {
    if (!linkedTicket || !ticketsReady.current || ticketsLoading || !user || !profile || loadError) return;
    const ticket = tickets.find((item) => item.id === linkedTicket);
    if (ticket) { setSelected(ticket); setPage("Tickets"); setLinkError(""); }
    else setLinkError("This ticket is unavailable or you do not have access to it.");
    setLinkedTicket(null);
  }, [linkedTicket, ticketsLoading, tickets, user, profile, loadError]);

  const visibleTickets = useMemo(() => tickets.filter((ticket) =>
    (operatorPortal || ticket.requesterId === user?.uid) &&
    (priority === "All priorities" || ticket.priority === priority) &&
    (statusFilter === "All statuses" || ticket.status === statusFilter) &&
    `${ticket.subject} ${ticket.requester} ${ticket.category} ${ticket.id}`.toLowerCase().includes(search.toLowerCase())
  ), [tickets, profile?.role, user?.uid, search, priority, statusFilter]);
  const myTickets = !operatorPortal || profile?.role === "Employee" ? tickets.filter((item) => item.requesterId === user?.uid) : tickets;
  const count = (status: Status) => myTickets.filter((item) => item.status === status).length;
  const selectedLive = selected ? tickets.find((item) => item.id === selected.id) || selected : null;
  const technicians = users.filter((item) => canWorkTickets(item.role) && item.status === "Active");

  async function queueMobile(id: string, ticket: Omit<TicketItem, "id">, photos: File[]) {
    if (!user || window.mtDesktop) throw new Error("No internet connection. Keep this form open and retry.");
    const queued: QueuedTicket = { id, uid: user.uid, ticket,
      photos: photos.map(file => ({ id: crypto.randomUUID(), file })), saved: false,
      attempted: true, message: "Saved on this device — waiting to send", createdAt: Date.now() };
    await saveQueued(queued);
    if (hasNativeOutbox()) {
      try { await nativeSession(user.uid, user.refreshToken); const status = await nativeEnqueue(queued); queued.message = status.message || "Saved for background upload"; }
      catch { queued.message = "Saved locally. Open the app and tap Retry now if background sending does not start."; }
      await saveQueued(queued);
    }
    pendingSubmission.current = null; setTicketPhotos([]); setCreateOpen(false); setPage("Tickets");
    notify("Request saved in your outbox. It will send when connected.");
    window.dispatchEvent(new Event("mt-outbox-send"));
  }
  async function createOnlineTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !profile || busy || ticketSubmitting.current) return;
    if (!navigator.onLine) { setCreateError("No internet connection. Connect to the internet and try again."); return; }
    const data = new FormData(event.currentTarget);
    ticketSubmitting.current = true;
    setBusy(true); setCreateError(""); setSubmitProgress("Submitting request…");
    try {
      const ticketRef = push(ref(database, "tickets"));
      const newTicket: Omit<TicketItem, "id"> = {
        subject: String(data.get("subject")).trim(), description: String(data.get("description")).trim(),
        category: String(data.get("category")), priority: "Unreviewed", reviewedAt: 0, reviewedBy: "",
        location: String(data.get("location")).trim(), impact: String(data.get("impact")),
        status: "Open", requesterId: user.uid, requester: profile.name, department: profile.department,
        technicianId: "", technician: "", createdAt: Date.now(), updatedAt: Date.now(),
      };
      validatePhotos(ticketPhotos);
      if (!pendingSubmission.current) pendingSubmission.current = restored
        ? { id: restored.id, ticket: restored.ticket as Omit<TicketItem, "id"> }
        : { id: ticketRef.key!, ticket: newTicket };
      const pending = pendingSubmission.current;
      const result = await submitWithPhotos(ticketPhotos, async () => {
        const token = await bounded(user.getIdToken());
        if (auth.currentUser?.uid !== user.uid) throw new Error("Your account changed. Sign in again.");
        const params = new URLSearchParams({ auth: token, orderBy: JSON.stringify("requesterId"), equalTo: JSON.stringify(user.uid) });
        let response: Response;
        try { response = await fetch(`${firebaseConfig.databaseURL}/tickets.json?${params}`, { signal: AbortSignal.timeout(25000) }); }
        catch { throw new Error("No internet connection or server unreachable. Your form has been kept. Try again when connected."); }
        if (response.status === 401 || response.status === 403) throw new Error("Access denied while checking your requests. Ask IT Admin to check Firebase permissions.");
        if (!response.ok) throw new Error("Connection to the ticket server is temporarily unavailable. Your form is kept.");
        const existing = (await response.json())?.[pending.id];
        if (existing) { await retainPhotos(user.uid, pending.id, ticketPhotos, file => restored?.photos.find(photo => photo.file === file)?.id); return { ...existing, id: pending.id } as TicketItem; }
        if (auth.currentUser?.uid !== user.uid) throw new Error("Your account changed. Sign in again.");
        pending.ticket = { ...newTicket, createdAt: pending.ticket.createdAt };
        await sendOnline(`${firebaseConfig.databaseURL}/tickets/${pending.id}.json?auth=${encodeURIComponent(token)}`, pending.ticket);
        await retainPhotos(user.uid, pending.id, ticketPhotos, file => restored?.photos.find(photo => photo.file === file)?.id);
        return { ...pending.ticket, id: pending.id };
      }, (id, file) => sendRetainedPhoto(id, file, uploadPhoto), (index, total) => setSubmitProgress(`Uploading photo ${index} of ${total}…`));
      wakeTicketNotifications(result.ticket.id);
      setSelected(result.ticket);
      setPhotoWarning(result.incomplete.length ? { id: result.ticket.id, message: "Ticket submitted, but some photos could not upload. Use Retry photos below; the missing photos are kept on this device. Do not submit another ticket." } : null);
      if (restored) await removeQueued(restored.id).catch(() => {});
      pendingSubmission.current = null; setRestored(null);
      setTicketPhotos([]); setCreateOpen(false); setPage("Tickets");
      notify("Request submitted for IT Admin review.");
    } catch (error) {
      const message = issueMessage(error);
      if (!window.mtDesktop && pendingSubmission.current && /connection|network|server unreachable|fetch|timeout|timed out|auth\/network-request-failed/i.test(message)) {
        try { await queueMobile(pendingSubmission.current.id, pendingSubmission.current.ticket, ticketPhotos); }
        catch (saveError) { setCreateError(issueMessage(saveError)); }
      } else setCreateError(message);
    }
    finally { setBusy(false); setSubmitProgress(""); ticketSubmitting.current = false; }
  }

  async function createTicket(event: FormEvent<HTMLFormElement>) {
    if (window.mtDesktop || (navigator.onLine && !offlineProfile)) return createOnlineTicket(event);
    event.preventDefault();
    if (!user || !profile || busy || ticketSubmitting.current) return;
    const data = new FormData(event.currentTarget);
    ticketSubmitting.current = true;
    setBusy(true); setCreateError(""); setSubmitProgress("Submitting request…");
    try {
      const ticketRef = push(ref(database, "tickets"));
      const newTicket: Omit<TicketItem, "id"> = {
        subject: String(data.get("subject")).trim(), description: String(data.get("description")).trim(),
        category: String(data.get("category")), priority: "Unreviewed", reviewedAt: 0, reviewedBy: "",
        location: String(data.get("location")).trim(), impact: String(data.get("impact")),
        status: "Open", requesterId: user.uid, requester: profile.name, department: profile.department,
        technicianId: "", technician: "", createdAt: Date.now(), updatedAt: Date.now(),
      };
      validatePhotos(ticketPhotos);
      const queued = {
        id: ticketRef.key!, uid: user.uid, ticket: newTicket,
        photos: ticketPhotos.map(file => ({ id: crypto.randomUUID(), file })),
        saved: false, attempted: false, message: "Saved on this device — waiting to send", createdAt: Date.now(),
      };
      await saveQueued(queued);
      if (hasNativeOutbox()) {
        setSubmitProgress("Saving for background upload…");
        try {
          await nativeSession(user.uid, user.refreshToken);
          const status = await nativeEnqueue(queued);
          queued.message = status.message || "Saved for background upload";
          await saveQueued(queued);
        } catch {
          queued.message = "Background transfer not confirmed. Keep this app open and tap Retry now.";
          await saveQueued(queued).catch(() => {});
        }
      }
      setTicketPhotos([]); setCreateOpen(false); setPage("Tickets");
      notify("Request saved in your outbox. It will send when connected.");
      window.dispatchEvent(new Event("mt-outbox-send"));
    } catch (error) { setCreateError(issueMessage(error)); }
    finally { setBusy(false); setSubmitProgress(""); ticketSubmitting.current = false; }
  }
  function ticketChanges() {
    if (!selectedLive || !profile || !user) return null;
    const fields: Partial<TicketItem> = {};
    const canEdit = operatorPortal && (canUpdateTicket(profile.role, user.uid, selectedLive) || canReviewTicket(profile.role, user.uid, selectedLive, backup));
    if (canEdit) {
      if (ticketDraft.status !== undefined) fields.status = ticketDraft.status;
      if (canReviewTicket(profile.role, user.uid, selectedLive, backup) && (ticketDraft.priority !== undefined || ticketDraft.technicianId !== undefined || ticketDraft.scheduledStart !== undefined || ticketDraft.deadline !== undefined)) {
        const priority = ticketDraft.priority ?? selectedLive.priority;
        const technician = technicians.find((person) => person.id === (ticketDraft.technicianId ?? selectedLive.technicianId));
        if (!priorities.includes(priority) || !technician) { notify("Choose a priority and an IT person before saving."); return null; }
        const start = ticketDraft.scheduledStart ?? selectedLive.scheduledStart;
        const end = ticketDraft.deadline ?? selectedLive.deadline;
        const scheduleRequired = !selectedLive.reviewedAt || technician.id !== selectedLive.technicianId || ticketDraft.scheduledStart !== undefined || ticketDraft.deadline !== undefined || !!start || !!end;
        if (scheduleRequired) {
          if (!start || !end || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) { notify("Enter the scheduled start and a deadline after the start."); return null; }
          Object.assign(fields, {scheduledStart:start, deadline:end});
        }
        Object.assign(fields, { priority, technicianId: technician.id, technician: technician.name, reviewedAt: Date.now(), reviewedBy: user.uid });
      }
      if (!selectedLive.reviewedAt && !fields.reviewedAt && fields.status && fields.status !== "Open") {
        notify("Choose a priority and an IT person before changing status."); return null;
      }
      fields.updatedAt = Date.now();
      fields.updatedBy = user.uid;
    }
    return { fields, canEdit };
  }
  async function saveTicketChanges() {
    if (!selectedLive || !user || !profile || noteSubmitting.current || pendingNote.current || !Object.keys(ticketDraft).length) return;
    const changes = ticketChanges();
    if (!changes?.canEdit) return;
    noteSubmitting.current = true; setNoteBusy(true); setReplyError(""); setReplyProgress("Saving ticket changes…");
    try {
      const token = await bounded(user.getIdToken());
      if (auth.currentUser?.uid !== user.uid) throw new Error("Your account changed. Sign in again.");
      await sendOnline(`${firebaseConfig.databaseURL}/tickets/${selectedLive.id}.json?auth=${encodeURIComponent(token)}`, changes.fields, navigator.onLine, fetch, "PATCH");
      setTicketDraft({});
      wakeTicketNotifications(selectedLive.id);
      notify("Ticket changes saved. No reply required.");
    } catch (error) { setReplyError(issueMessage(error)); }
    finally { noteSubmitting.current = false; setNoteBusy(false); setReplyProgress(""); }
  }
  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedLive || !profile || !user || noteSubmitting.current || !(selectedLive.requesterId === user.uid || (operatorPortal && (canUpdateTicket(profile.role, user.uid, selectedLive) || canReviewTicket(profile.role, user.uid, selectedLive, backup))))) return;
    const form = event.currentTarget;
    const value = replyDraft.trim() || (replyPhotos.length ? "Attached screenshot(s)." : "");
    if (!value || value.length > 4000) return;
    const changes = ticketChanges();
    if (!changes) return;
    const { fields, canEdit } = changes;
    noteSubmitting.current = true; setNoteBusy(true); setReplyError(""); setReplyProgress("Saving reply…");
    try {
      if (!navigator.onLine) throw new Error("No internet connection. Your reply and changes are kept. Retry when connected.");
      if (replyPhotos.length) {
        setReplyProgress("Checking attachments…");
        const { files } = await driveRequest<{ files: DrivePhoto[] }>(selectedLive.id, "list");
        if (files.length + replyPhotos.length > MAX_PHOTOS) throw new Error(`This ticket already has ${files.length} photos. A ticket can contain up to ${MAX_PHOTOS} photos in total.`);
      }
      if (!pendingNote.current) pendingNote.current = { ticketId: selectedLive.id,
        id: push(ref(database, `tickets/${selectedLive.id}/updates`)).key!,
        note: { text: value, author: profile.name, authorId: user.uid, createdAt: Date.now() }, fields, canEdit };
      const pending = pendingNote.current;
      const result = await submitWithPhotos(replyPhotos, async () => {
        const token = await bounded(user.getIdToken());
        if (auth.currentUser?.uid !== user.uid) throw new Error("Your account changed. Sign in again.");
        await saveReply({ base: firebaseConfig.databaseURL, token, uid: user.uid, role: profile.role,
          requesterId: selectedLive.requesterId, backup, ...pending });
        await retainPhotos(user.uid, pending.ticketId, replyPhotos);
        return { id: pending.ticketId };
      }, (id, file) => sendRetainedPhoto(id, file, uploadPhoto), (index, total) => setReplyProgress(`Uploading photo ${index} of ${total}…`));
      pendingNote.current = null;
      wakeTicketNotifications(selectedLive.id);
      form.reset(); setTicketDraft({}); setReplyDraft(""); setReplyPhotos([]);
      setPhotoRevision(revision => revision + 1);
      if (result.incomplete.length) {
        setPhotoWarning({ id: selectedLive.id, message: `Your reply was saved, but some photos could not be confirmed: ${result.incomplete.map(file => file.name).join(", ")}. ${issueMessage(result.error)} Use Retry photos below. The photos are kept on this device; do not resend your reply.` });
        notify("Reply saved. Please check the photo upload warning.");
      } else {
        setPhotoWarning(null); notify("Reply and attachments saved. Email notification queued.");
      }
    } catch (error) { setReplyError(issueMessage(error) + (pendingNote.current ? " Retry sends the same reply and changes to prevent duplicates." : "")); }
    finally { noteSubmitting.current = false; setNoteBusy(false); setReplyProgress(""); }
  }
  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!operatorPortal || profile?.role !== "IT Admin" || userSubmitting.current) return;
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email")).trim().toLowerCase();
    const input = {
      name: String(data.get("name")).trim(), email, role: String(data.get("role")) as Role,
      department: String(data.get("department")).trim(),
    };
    setUserError("");
    userSubmitting.current = true;
    setUserBusy(true);
    try {
      if (!input.name || !input.department) throw new Error("Enter a name and department.");
      if (userMode === "link") {
        const uid = String(data.get("uid")).trim();
        if (!uid || [...uid].some((character) => ".#$[]/".includes(character))) throw new Error("Paste a valid Firebase User UID.");
        if (users.some((person) => person.id === uid || person.email.toLowerCase() === email)) throw new Error("A helpdesk profile already exists for this account.");
        await set(ref(database, `users/${uid}`), { ...input, status: "Active", mustChangePassword: false, createdAt: Date.now() });
        setUserOpen(false); notify("Helpdesk profile linked to the Firebase account.");
      } else {
        const password = String(data.get("password") || "") || generateTemporaryPassword();
        const uid = await provisionUser(input, password);
        setUserOpen(false); setCopyFeedback(""); setCredentials({ uid, email, password, role: input.role });
        setWelcomeSent(false); setWelcomeStatus("Account created. Sending welcome email…");
        try { await sendUserWelcome(uid, password); setWelcomeSent(true); setWelcomeStatus("Welcome email sent with the login link and temporary password."); }
        catch { setWelcomeStatus("Account created, but the welcome email was not confirmed. Check the Apps Script deployment, then click Retry email. Do not create the account again."); }
        notify("User account created.");
      }
    } catch (error) { setUserError(issueMessage(error)); }
    finally { userSubmitting.current = false; setUserBusy(false); }
  }
  async function changeRole(person: Profile, role: Role) {
    if (person.id === user?.uid || profile?.role !== "IT Admin") return;
    try { await update(ref(database, `users/${person.id}`), { role }); notify("Role updated."); }
    catch (error) { notify(issueMessage(error)); }
  }
  async function deleteTicket() {
    if (!operatorPortal || profile?.role !== "IT Admin" || !deleteTarget || deletingTicket.current) return;
    deletingTicket.current = true;
    setDeleting(true); setDeleteError("");
    try {
      await remove(ref(database, `tickets/${deleteTarget.id}`));
      setSelected(null); setDeleteTarget(null); notify("Ticket submission deleted.");
    } catch (error) { setDeleteError(issueMessage(error)); }
    finally { deletingTicket.current = false; setDeleting(false); }
  }


  if (authLoading || profileLoading) return <div className="auth-loading">Loading helpdesk…</div>;
  if (!user) return <LoginScreen />;
  if (!profile) return <main className="access-denied"><CircleAlert size={28} /><h1>Account access is not configured</h1><p>{loadError || "Your account needs a helpdesk user profile. Ask an IT Administrator to add your account."}</p><button className="secondary-btn" onClick={() => logout()}>Sign out</button></main>;
  if (profile.status !== "Active") return <main className="access-denied"><CircleAlert size={28} /><h1>Account suspended</h1><p>Contact an IT Administrator to restore access.</p><button className="secondary-btn" onClick={() => logout()}>Sign out</button></main>;

  if (profile.mustChangePassword) return <TemporaryPasswordForm key={user.uid} user={user} />;

  if (operatorPortal && !isStaffRole(profile.role)) return <main className="access-denied"><ShieldCheck size={28}/><h1>Staff access only</h1><p>Use the request portal to submit and track your support requests.</p><a className="primary-btn" href={import.meta.env.BASE_URL}>Open request portal</a><button className="secondary-btn" onClick={() => logout()}>Sign out</button></main>;

  return <div className="app-shell">
    <aside className={`sidebar ${menuOpen ? "mobile-open" : ""}`}>
      <div className="brand"><div className="brand-mark"><Headphones size={21} /></div><div><strong>Mountain Torq</strong><span>IT Helpdesk</span></div><button className="icon-btn close-mobile" onClick={() => setMenuOpen(false)}><X size={19}/></button></div>
      <nav className="sidebar-nav"><p className="nav-heading">Workspace</p>
        {([... (operatorPortal ? ["Dashboard", "Tickets"] : ["Tickets"]), ...(operatorPortal && profile.role === "IT Admin" ? ["Users", "UPS Reminders", "Leave & Handover"] : []), ...(operatorPortal && canUseCalendar(profile.role) ? ["IT Calendar"] : []), ...(operatorPortal && canViewMonitoring(profile.role) ? ["Device Monitoring"] : [])] as Array<typeof page>).map((name) => {
          const Icon = name === "IT Calendar" ? CalendarDays : name === "Dashboard" ? LayoutDashboard : name === "Tickets" ? Ticket : name === "Device Monitoring" ? Monitor : name === "UPS Reminders" ? Clock3 : Users;
          return <button key={name} className={`nav-item ${page === name ? "active" : ""}`} onClick={() => { setPage(name); setMenuOpen(false); }}><Icon size={18}/>{!operatorPortal && name === "Tickets" ? "My requests" : name}</button>;
        })}
      </nav>
      <InstallApp/>
      <div className="sidebar-user"><div className="avatar avatar-navy">{initials(displayName(profile.name))}</div><div><strong>{displayName(profile.name)}</strong><span>{profile.role}</span></div><button className="icon-btn" title="Sign out" aria-label="Sign out" onClick={() => logout()}><LogOut size={18}/></button></div>
    </aside>
    {menuOpen && <button className="sidebar-backdrop" aria-label="Close menu" onClick={() => setMenuOpen(false)}/>}
    <main className="main"><header className="topbar"><button className="icon-btn menu-btn" aria-label="Open menu" onClick={() => setMenuOpen(true)}><Menu size={21}/></button><span className="header-title">Mountain Torq IT Helpdesk · {operatorPortal ? "Staff portal" : "Request portal"}</span><span className="header-account">{profile.email}</span>
      {onPhone && !offlineProfile && <MobileTicketAlerts key={user.uid+":"+profile.role+":"+backup}
        uid={user.uid} role={backup ? "Ticket Backup" : profile.role} tickets={tickets}
        ready={!ticketsLoading && ticketsReady.current && !loadError}
        open={id=>{
          if ((createOpen || (selected && selected.id!==id)) && !window.confirm("Leave the current form and open this ticket? Unsaved edits may be lost.")) return;
          setMenuOpen(false);setCreateOpen(false);setLinkedTicket(id);
        }}/>}
      </header>
      <div className="content">
        {backup && <p className="outbox">Temporary ticket coverage for {displayName(coverage?.adminName || "IT team member")}. You can review and assign unassigned requests until {new Date(coverage!.endAt).toLocaleString("en-MY",{timeZone:"Asia/Kuala_Lumpur"})} (Malaysia time).</p>}
        {offlineProfile && <p className="outbox">Offline draft mode — you can save a new request. Your account and access will be verified before it is sent.</p>}
        <PendingPhotos uid={user.uid} busy={busy || noteBusy} onUploaded={() => { setPhotoRevision(revision => revision + 1); setPhotoWarning(null); }} />
        {window.mtDesktop ? <SavedRequests uid={user.uid} restore={entry => { setRestored(entry); pendingSubmission.current = null; setTicketPhotos(entry.photos.filter(p => !p.sent).map(p => p.file)); setCreateError(""); setCreateOpen(true); }} /> : <Outbox uid={user.uid} />}
        <div className="page-heading"><div><h1>{page === "Dashboard" ? `Welcome, ${displayName(profile.name)}` : !operatorPortal ? "My requests" : page}</h1><p>{page === "Dashboard" ? "Your helpdesk at a glance." : page === "Tickets" ? operatorPortal ? "Review and manage support requests." : "Submit a request and follow its progress." : page === "Device Monitoring" ? "Computer health and performance across your locations." : page === "UPS Reminders" ? "Schedule staff reminders and review acknowledgments." : page === "IT Calendar" ? "Plan IT work, site visits and team coverage." : page === "Leave & Handover" ? "Arrange backup coverage and transfer open tickets." : "Manage helpdesk accounts."}</p></div>
          {page !== "IT Calendar" && page !== "Device Monitoring" && page !== "UPS Reminders" && page !== "Leave & Handover" && <button className="primary-btn" onClick={() => { if (page === "Users") { setUserMode("create"); setUserError(""); setUserOpen(true); } else setCreateOpen(true); }}>{page === "Users" ? <UserPlus size={17}/> : <Plus size={17}/>} {page === "Users" ? "Create user" : "Submit request"}</button>}
        </div>
        {linkError && <div className="auth-message error workspace-error" role="alert">{linkError}</div>}
        {loadError && <div className="auth-message error workspace-error"><CircleAlert size={17}/>{loadError}</div>}
        {calendarReminder.notice && operatorPortal && canUseCalendar(profile.role) && <div className="panel" role="alert"><strong>{calendarReminder.notice.title}</strong><p>{calendarReminder.notice.body}</p><button className="primary-btn" onClick={()=>{setPage("IT Calendar");calendarReminder.dismiss();}}>Open calendar</button> <button className="secondary-btn" onClick={calendarReminder.dismiss}>Dismiss</button></div>}
        {page === "IT Calendar" && operatorPortal && canUseCalendar(profile.role) && <ITCalendar key={user.uid + profile.role} uid={user.uid} name={profile.name} role={profile.role} users={users} tickets={tickets} openTicket={id=>{const item=tickets.find(t=>t.id===id);if(item){setSelected(item);setPage("Tickets");}}}/>}
        {page === "Leave & Handover" && profile.role === "IT Admin" && <LeaveHandover uid={user.uid} users={users} tickets={tickets}/>}
        {page === "Device Monitoring" && operatorPortal && <DeviceMonitoring role={profile.role}/>}
        {page === "UPS Reminders" && operatorPortal && <Reminders role={profile.role}/>}
        {page === "Dashboard" && <>
          <section className="stats-grid">{[
            ["Awaiting review", myTickets.filter((item) => !item.reviewedAt).length, "blue"], ["In progress", count("In Progress"), "violet"],
            ["Pending", count("Pending"), "amber"], ["Resolved", count("Resolved"), "green"]
          ].map(([label, value, tone]) => <article className="stat-card" key={label}><div className={`stat-icon ${tone}`}><Ticket size={19}/></div><span className="stat-label">{label}</span><strong className="stat-value">{value}</strong></article>)}</section>
          <section className="panel tickets-panel dashboard-tickets"><div className="panel-heading tickets-heading"><div><h2>Recent tickets</h2><p>Latest support requests</p></div><button className="text-btn" onClick={() => setPage("Tickets")}>View all</button></div>
            {ticketsLoading ? <div className="empty-state">Loading tickets…</div> : myTickets.length ? <div className="compact-ticket-list">{myTickets.slice(0, 5).map((item) => <button key={item.id} onClick={() => setSelected(item)}><span><strong>{item.subject}</strong><small>{displayName(item.requester)} · {displayDate(item.createdAt)}</small></span><span className={`status ${item.status.toLowerCase().replace(/ /g, "-")}`}>{item.status}</span></button>)}</div> : <div className="empty-state"><strong>No tickets yet</strong><p>Create the first ticket to start tracking support requests.</p><button className="secondary-btn" onClick={() => setCreateOpen(true)}>Create ticket</button></div>}
          </section>
        </>}
        {page === "Tickets" && <section className="panel tickets-panel"><div className="panel-heading tickets-heading"><div><h2>{!operatorPortal ? "My requests" : "Request queue"}</h2><p>{visibleTickets.length} ticket{visibleTickets.length === 1 ? "" : "s"}</p></div>{operatorPortal && profile.role === "IT Admin" && <ReportDownload tickets={myTickets} disabled={ticketsLoading || !!loadError}/>}</div>
          <div className="table-tools"><label className="table-search"><Search size={16}/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tickets" aria-label="Search tickets"/></label>
            <div className="filter-group"><label><Filter size={15}/><select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter priority"><option>All priorities</option>{["Unreviewed", ...priorities].map((p) => <option key={p}>{p}</option>)}</select><ChevronDown size={14}/></label>
              <label><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter status"><option>All statuses</option>{statuses.map((s) => <option key={s}>{s}</option>)}</select><ChevronDown size={14}/></label></div>
          </div>
          {ticketsLoading ? <div className="empty-state">Loading tickets…</div> : !visibleTickets.length ? <div className="empty-state"><strong>{tickets.length ? "No matching tickets" : "No tickets yet"}</strong><p>{tickets.length ? "Try changing your search or filters." : "Create the first ticket to get started."}</p></div> : <div className="table-scroll"><table><thead><tr><th>Ticket</th><th>Requester</th><th>Priority</th><th>Status</th><th>Assigned to</th><th>Created</th></tr></thead><tbody>{visibleTickets.map((item) => <tr key={item.id} onClick={() => setSelected(item)}><td><button className="ticket-name"><strong>{item.subject}</strong><span>#{item.id.slice(-7)} · {item.category}</span></button></td><td>{displayName(item.requester)}</td><td><span className={`badge ${item.reviewedAt ? item.priority.toLowerCase() : "unreviewed"}`}>{item.reviewedAt ? item.priority : "Awaiting review"}</span></td><td><span className={`status ${item.status.toLowerCase().replace(/ /g, "-")}`}>{item.status}</span></td><td>{displayName(item.technician) || "Unassigned"}</td><td>{displayDate(item.createdAt)}</td></tr>)}</tbody></table></div>}
        </section>}
        {page === "Users" && profile.role === "IT Admin" && <section className="panel users-panel"><div className="panel-heading users-heading"><div><h2>User directory</h2><p>{users.length} registered profile{users.length === 1 ? "" : "s"}</p></div><button className="text-btn" onClick={() => { setUserMode("link"); setUserError(""); setUserOpen(true); }}>Link existing account</button></div><div className="table-scroll"><table className="users-table"><thead><tr><th>User</th><th>Role</th><th>Department</th><th>Status</th><th>Security</th></tr></thead><tbody>{users.map((person) => <tr key={person.id}><td><div className="person user-person"><div className="mini-avatar">{initials(displayName(person.name))}</div><div><strong>{displayName(person.name)}</strong><span>{person.email}</span></div></div></td><td><select value={person.role} onChange={(e) => changeRole(person, e.target.value as Role)} disabled={person.id === user.uid} aria-label={`Role for ${displayName(person.name)}`}><option>Employee</option><option>IT Technician</option><option>IT Admin</option><option>Management</option></select></td><td>{person.department}</td><td>{person.status}</td><td><button className="reset-btn" onClick={async () => { try { await navigator.clipboard.writeText(portalLink(import.meta.env.BASE_URL, window.location.origin, person.role, person.email)); notify("Login link copied."); } catch { notify("Copy unavailable. Please try another browser."); } }}>Copy login link</button><button className="reset-btn" onClick={async () => { try { await sendUserPasswordReset(person.email); notify("Password reset email sent."); } catch (error) { notify(issueMessage(error)); } }}>Send reset email</button></td></tr>)}</tbody></table>{!users.length && <div className="empty-state">No user profiles found.</div>}</div></section>}
      </div>
    </main>
    {createOpen && <div className="modal-layer" role="dialog" aria-modal="true" aria-label="Submit request"><button className="modal-backdrop" aria-label="Close request form" disabled={busy} onClick={closeCreate}/><form className="ticket-modal" onSubmit={createTicket} onPaste={pasteTicket}><div className="modal-heading"><div><h2>Submit support request</h2><p>Describe the issue so the IT team can help.</p></div><button type="button" className="icon-btn" aria-label="Close request form" disabled={busy} onClick={closeCreate}><X size={20}/></button></div><fieldset className="form-body" disabled={busy}>
      <label className="full">Subject<input name="subject" defaultValue={restored?.ticket.subject || ""} required maxLength={160} autoFocus placeholder="Short summary of the issue"/></label><label className="full">Description<textarea name="description" defaultValue={restored?.ticket.description || ""} required rows={4} placeholder="What happened, and how is it affecting your work?"/></label>
      <label>Category<select name="category" required defaultValue={restored?.ticket.category || ""}><option value="" disabled>Select category</option><option>Hardware</option><option>Software</option><option>Network</option><option>Access</option><option>Email</option><option>Other</option></select></label>
      <div className="request-review-info full">IT Admin will review your request, determine its priority, and assign an IT person.</div>
      <label>Location<input name="location" defaultValue={restored?.ticket.location || ""} placeholder="e.g. KK Office" required/></label><label>Business impact<select name="impact" defaultValue={restored?.ticket.impact || "Single User"}><option>Single User</option><option>Multiple Users</option><option>Department</option><option>Entire Company</option></select></label>
      {driveReady && <TicketPhotoPicker files={ticketPhotos} onChange={files => { setTicketPhotos(files); setCreateError(""); }} disabled={busy} pasteHint/>}
      {createError && <div className="auth-message error full" role="alert">{createError}</div>}
      {busy && <div className="submission-progress full" role="status">{submitProgress} Please keep this page open.</div>}
    </fieldset><div className="modal-actions"><button type="button" className="secondary-btn" disabled={busy} onClick={closeCreate}>Cancel</button><button className="primary-btn" disabled={busy}>{busy ? submitProgress : "Submit request"}</button></div></form></div>}
    {userOpen && profile.role === "IT Admin" && <div className="modal-layer" role="dialog" aria-modal="true" aria-label={userMode === "create" ? "Create user" : "Link existing account"}>
      <button className="modal-backdrop" aria-label="Close user form" disabled={userBusy} onClick={() => setUserOpen(false)}/>
      <form className="ticket-modal" onSubmit={createUser}>
        <div className="modal-heading"><div><h2>{userMode === "create" ? "Create user" : "Link existing account"}</h2><p>{userMode === "create" ? "Create a login and assign helpdesk access." : "Add a helpdesk profile for an account already in Firebase Authentication."}</p></div><button type="button" className="icon-btn" aria-label="Close user form" disabled={userBusy} onClick={() => setUserOpen(false)}><X size={20}/></button></div>
        <fieldset className="form-body user-form-fields" disabled={userBusy}>
          {userMode === "link" && <label className="full">Firebase User UID<input name="uid" required autoFocus placeholder="Paste the UID from Firebase Authentication"/></label>}
          <label>Full name<input name="name" required autoFocus={userMode === "create"} maxLength={120} autoComplete="off"/></label>
          <label>Work email<input name="email" type="email" required autoComplete="off"/></label>
          <label>Role<select name="role" defaultValue="Employee">{(["Employee", "IT Technician", "IT Admin", "Management"] as Role[]).map((role) => <option key={role}>{role}</option>)}</select></label>
          <label>Department<input name="department" required maxLength={120} placeholder="e.g. Operations"/></label>
          {userMode === "create" && <label className="full">Temporary password<input name="password" type="password" minLength={8} autoComplete="new-password" placeholder="Leave blank to generate a password"/><small>At least 8 characters. The user will be asked to choose a new password on first sign-in.</small></label>}
          {userError && <div className="auth-message error full user-form-message" role="alert"><CircleAlert size={16}/>{userError}</div>}
        </fieldset>
        <div className="modal-actions"><button type="button" className="secondary-btn" disabled={userBusy} onClick={() => setUserOpen(false)}>Cancel</button><button className="primary-btn" disabled={userBusy}>{userBusy ? "Saving…" : userMode === "create" ? "Create user" : "Link account"}</button></div>
      </form>
    </div>}
    {credentials && profile.role === "IT Admin" && <div className="modal-layer" role="dialog" aria-modal="true" aria-label="User account created">
      <div className="modal-backdrop"/>
      <div className="ticket-modal credential-modal">
        <div className="credential-icon"><Check size={23}/></div><h2>User account created</h2><p>{credentials.email} can now sign in. The welcome email includes the login link and temporary password.</p>
        <div className="credential-field"><div><span>Temporary password</span><strong>{credentials.password}</strong></div><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(credentials.password); setCopyFeedback("Password copied."); } catch { setCopyFeedback("Copy unavailable. Select and copy the password manually."); } }}>Copy</button></div>
        <div className="credential-field login-link-field"><div><span>Login link</span><strong>{portalLink(import.meta.env.BASE_URL, window.location.origin, credentials.role, credentials.email)}</strong></div><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(portalLink(import.meta.env.BASE_URL, window.location.origin, credentials.role, credentials.email)); setCopyFeedback("Login link copied."); } catch { setCopyFeedback("Select and copy the link manually."); } }}>Copy link</button></div>
        <p className="credential-warning">This password is shown only here. Copy it before closing.</p><p role="status">{copyFeedback}</p>
        <p role="status">{welcomeStatus}</p><div className="credential-actions">{!welcomeSent && <button className="secondary-btn" disabled={userBusy} onClick={async () => { if (userSubmitting.current) return; userSubmitting.current = true; setUserBusy(true); try { await sendUserWelcome(credentials.uid, credentials.password); setWelcomeSent(true); setWelcomeStatus("Welcome email sent."); } catch { setWelcomeStatus("Email could not be confirmed. Check the Apps Script deployment and try again."); } finally { userSubmitting.current = false; setUserBusy(false); } }}>{userBusy ? "Sending…" : "Retry email"}</button>}<button className="primary-btn" disabled={userBusy} onClick={() => setCredentials(null)}>Done</button></div>
      </div>
    </div>}
    {selectedLive && <div className="drawer-layer"><button className="drawer-backdrop" onClick={closeTicket}/><aside className="ticket-drawer"><div className="drawer-head"><span>Ticket #{selectedLive.id.slice(-7)}</span><button className="icon-btn" onClick={closeTicket}><X size={20}/></button></div><div className="drawer-body"><h2>{selectedLive.subject}</h2><p className="ticket-description">{selectedLive.description}</p><div className="detail-grid"><div><span>Requester</span><strong>{displayName(selectedLive.requester)}</strong></div><div><span>Created</span><strong>{displayDate(selectedLive.createdAt)}</strong></div><div><span>Department</span><strong>{selectedLive.department}</strong></div><div><span>Location</span><strong>{selectedLive.location}</strong></div><div><span>Category</span><strong>{selectedLive.category}</strong></div><div><span>Priority</span><strong>{selectedLive.reviewedAt ? selectedLive.priority : "Awaiting review"}</strong></div><div><span>Business impact</span><strong>{selectedLive.impact}</strong></div></div>
      {selectedLive.scheduledStart && selectedLive.deadline ? <div className="request-review-info">Scheduled start: {new Date(selectedLive.scheduledStart).toLocaleString("en-MY",{timeZone:"Asia/Kuala_Lumpur"})} · Deadline: {new Date(selectedLive.deadline).toLocaleString("en-MY",{timeZone:"Asia/Kuala_Lumpur"})}{selectedLive.status!=="Resolved" && selectedLive.deadline<Date.now() && <strong> · Overdue</strong>}</div> : null}
      <div className="request-review-info">{selectedLive.reviewedAt ? `Reviewed · ${selectedLive.priority} priority · Assigned to ${displayName(selectedLive.technician)}` : "Awaiting IT Admin review. Priority and assignment have not been set."}</div>
      {operatorPortal && canReviewTicket(profile.role, user.uid, selectedLive, backup) && <div className="admin-review-form">
        <h3>{selectedLive.reviewedAt ? "Update priority and assignment" : "Review request"}</h3>
        <label>1. Determine priority<select name="reviewPriority" disabled={noteBusy} value={ticketDraft.priority ?? (selectedLive.reviewedAt ? selectedLive.priority : "")} onChange={(e) => setTicketDraft((draft) => ({ ...draft, priority: e.target.value as Priority }))}><option value="" disabled>Select priority</option>{priorities.map((priority) => <option key={priority}>{priority}</option>)}</select></label>
        <label>2. Assign IT person<select name="technician" disabled={noteBusy} value={ticketDraft.technicianId ?? selectedLive.technicianId ?? ""} onChange={(e) => setTicketDraft((draft) => ({ ...draft, technicianId: e.target.value }))}><option value="" disabled>Select IT person</option>{technicians.map((person) => <option key={person.id} value={person.id}>{displayName(person.name)}{person.id === user.uid ? " (myself)" : ""}</option>)}</select></label>
        <label>3. Scheduled start (Malaysia time)<input type="datetime-local" disabled={noteBusy} value={(ticketDraft.scheduledStart ?? selectedLive.scheduledStart) ? malaysiaInput((ticketDraft.scheduledStart ?? selectedLive.scheduledStart)!) : ""} onChange={e=>setTicketDraft(d=>({...d,scheduledStart:parseCalendarTime(e.target.value)||0}))}/></label>
        <label>4. Deadline (Malaysia time)<input type="datetime-local" disabled={noteBusy} value={(ticketDraft.deadline ?? selectedLive.deadline) ? malaysiaInput((ticketDraft.deadline ?? selectedLive.deadline)!) : ""} onChange={e=>setTicketDraft(d=>({...d,deadline:parseCalendarTime(e.target.value)||0}))}/></label>
      </div>}
      <div className="ticket-controls"><label>Status<select value={ticketDraft.status ?? selectedLive.status} disabled={noteBusy || !operatorPortal || !(canUpdateTicket(profile.role, user.uid, selectedLive) || canReviewTicket(profile.role, user.uid, selectedLive, backup))} onChange={(e) => setTicketDraft((draft) => ({ ...draft, status: e.target.value as Status }))}>{statuses.map((status) => <option key={status}>{status}</option>)}</select></label></div>
      {operatorPortal && (canUpdateTicket(profile.role, user.uid, selectedLive) || canReviewTicket(profile.role, user.uid, selectedLive, backup)) && <p className="request-review-info" role="status">{Object.keys(ticketDraft).length ? "Unsaved changes. " : ""}Save ticket changes without writing a reply. Standard ticket notifications still apply.</p>}
      {operatorPortal && (canUpdateTicket(profile.role, user.uid, selectedLive) || canReviewTicket(profile.role, user.uid, selectedLive, backup)) && <button type="button" className="primary-btn" disabled={noteBusy || !!pendingNote.current || !Object.keys(ticketDraft).length} onClick={saveTicketChanges}>{noteBusy && replyProgress==="Saving ticket changes…" ? "Saving…" : "Save ticket changes"}</button>}
      {photoWarning?.id === selectedLive.id && <div className="auth-message error attachment-warning" role="alert">{photoWarning.message}</div>}
      <DriveAttachments key={`${selectedLive.id}-${photoRevision}`} ticketId={selectedLive.id} canUpload={selectedLive.requesterId === user.uid || profile.role === "IT Admin" || (operatorPortal && (canUpdateTicket(profile.role, user.uid, selectedLive) || canReviewTicket(profile.role, user.uid, selectedLive, backup)))}/>
      <h3>Updates</h3>{Object.entries(selectedLive.updates || {}).sort((a,b) => a[1].createdAt - b[1].createdAt).map(([id, note]) => <div className="ticket-note" key={id}><p>{note.text}</p><small>{displayName(note.author)} · {displayDate(note.createdAt)}</small></div>)}{!selectedLive.updates && <p className="muted-cell">No updates yet.</p>}
      {(selectedLive.requesterId === user.uid || (operatorPortal && (canUpdateTicket(profile.role, user.uid, selectedLive) || canReviewTicket(profile.role, user.uid, selectedLive, backup)))) && <form className="ticket-note-form" onSubmit={addNote}><label>Reply / update<textarea name="note" onPaste={pasteReply} value={replyDraft} onChange={(e) => setReplyDraft(e.target.value)} rows={3} readOnly={!!pendingNote.current} required={!replyPhotos.length} maxLength={4000} disabled={noteBusy} placeholder="Write a reply, or paste a screenshot here (Ctrl + V)"/></label>{driveReady && <><p className="muted-cell">Paste a screenshot with Ctrl + V, or choose a photo below. Photos upload when you click Send reply. Maximum 5 photos per ticket.</p><TicketPhotoPicker files={replyPhotos} onChange={setReplyPhotos} disabled={noteBusy}/></>}{replyError && <div className="auth-message error" role="alert">{replyError}</div>}{noteBusy && <p role="status">{replyProgress} Please keep this page open.</p>}<button className="primary-btn" disabled={noteBusy}>{noteBusy ? "Sending…" : "Send reply"}</button></form>}
      {operatorPortal && profile.role === "IT Admin" && <div className="ticket-delete-section"><button type="button" className="danger-btn" onClick={() => { setDeleteError(""); setDeleteTarget(selectedLive); }}>Delete ticket</button></div>}
      </div></aside></div>}
    {deleteTarget && operatorPortal && profile.role === "IT Admin" && <div className="modal-layer" role="alertdialog" aria-modal="true" aria-labelledby="delete-ticket-title" aria-describedby="delete-ticket-description">
      <button className="modal-backdrop" aria-label="Cancel deletion" disabled={deleting} onClick={() => setDeleteTarget(null)}/>
      <div className="ticket-modal delete-ticket-modal"><div className="modal-heading"><h2 id="delete-ticket-title">Delete this ticket?</h2></div><div className="delete-ticket-copy">
        <strong>{deleteTarget.subject}</strong><p id="delete-ticket-description">This permanently removes the submission and all its updates. It cannot be undone. Uploaded photos stay in your Google Drive archive.</p>
        {deleteError && <div className="auth-message error" role="alert">{deleteError}</div>}
      </div><div className="modal-actions"><button type="button" className="secondary-btn" disabled={deleting} onClick={() => setDeleteTarget(null)}>Cancel</button><button type="button" className="danger-btn" disabled={deleting} onClick={deleteTicket}>{deleting ? "Deleting…" : "Delete permanently"}</button></div></div>
    </div>}
    {toast && <div className="toast" role="status"><Check size={17}/>{toast}</div>}
  </div>;
}





