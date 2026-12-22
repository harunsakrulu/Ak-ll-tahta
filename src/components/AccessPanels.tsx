import { useEffect } from 'react';
import { Check, Loader2, Monitor, ShieldAlert, ShieldCheck, Tablet, X } from 'lucide-react';
import type { AccessState, QrJoinNotice } from '../hooks/useRoomSync';
import type { AccessRequest, ConnectedPeer, PeerRole, TrustedDeviceInfo } from '../types/sync';

function roleText(role: PeerRole): string {
  return role === 'board' ? 'tahta olarak' : 'tablet olarak';
}

function RoleIcon({ role, className }: { role: PeerRole; className?: string }) {
  return role === 'board' ? <Monitor className={className} /> : <Tablet className={className} />;
}

interface AccessRequestsProps {
  requests: AccessRequest[];
  onDecide: (requestId: string, accept: boolean) => void;
  qrJoinNotice: QrJoinNotice | null;
  onDismissNotice: () => void;
  onRevoke: (clientId: string) => void;
  /** Enter accepts and Escape rejects the oldest request (handy when the board's touch does not work). */
  keyboardShortcuts?: boolean;
}

/**
 * Floating cards on a device that is already in the room: devices asking to join,
 * and a short notice when a device joined with the QR code.
 */
export function AccessRequests({
  requests,
  onDecide,
  qrJoinNotice,
  onDismissNotice,
  onRevoke,
  keyboardShortcuts = false,
}: AccessRequestsProps) {
  const first = requests[0];

  useEffect(() => {
    if (!keyboardShortcuts || !first) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.repeat) return;
      if (e.key === 'Enter') {
        // On a button of the card itself (reached with Tab), Enter presses that button, e.g. "Reddet".
        if (target?.closest('[data-access-panel]')) return;
        e.preventDefault();
        onDecide(first.requestId, true);
      } else if (e.key === 'Escape') {
        // The request comes first: a window that is open underneath stays open.
        e.preventDefault();
        e.stopImmediatePropagation();
        onDecide(first.requestId, false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [keyboardShortcuts, first, onDecide]);

  useEffect(() => {
    if (!qrJoinNotice) return;
    const timer = window.setTimeout(onDismissNotice, 20000);
    return () => window.clearTimeout(timer);
  }, [qrJoinNotice, onDismissNotice]);

  if (requests.length === 0 && !qrJoinNotice) return null;

  return (
    <div data-access-panel className="fixed top-4 left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-2rem)] max-w-lg flex flex-col gap-3">
      {requests.map((req, index) => (
        <div
          key={req.requestId}
          role="alertdialog"
          aria-label="Bağlanma isteği"
          className="rounded-2xl bg-white text-slate-900 border border-amber-300 shadow-2xl px-5 py-4"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">
                Yeni bir cihaz {roleText(req.role)} bağlanmak istiyor
              </p>
              <p className="text-sm text-slate-700 mt-0.5 truncate">{req.deviceLabel}</p>
              <p className="text-xs text-slate-500 mt-1">
                Tanımıyorsanız reddedin. Kabul edilen cihaz tahtayı yönetebilir.
              </p>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => onDecide(req.requestId, false)}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium flex items-center gap-1.5"
            >
              <X className="w-4 h-4" />
              Reddet{keyboardShortcuts && index === 0 ? ' (Esc)' : ''}
            </button>
            <button
              type="button"
              onClick={() => onDecide(req.requestId, true)}
              className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              Kabul et{keyboardShortcuts && index === 0 ? ' (Enter)' : ''}
            </button>
          </div>
        </div>
      ))}

      {qrJoinNotice && (
        <div
          role="status"
          className="rounded-2xl bg-white text-slate-900 border border-sky-200 shadow-xl px-5 py-3 flex items-center gap-3"
        >
          <ShieldCheck className="w-5 h-5 text-sky-600 shrink-0" />
          <p className="text-sm flex-1 min-w-0">
            <span className="font-semibold">{qrJoinNotice.deviceLabel}</span> QR kodla{' '}
            {roleText(qrJoinNotice.role)} bağlandı.
          </p>
          <button
            type="button"
            onClick={() => {
              onRevoke(qrJoinNotice.clientId);
              onDismissNotice();
            }}
            className="min-h-[40px] px-3 rounded-lg text-rose-700 hover:bg-rose-50 text-xs font-semibold whitespace-nowrap"
          >
            Bu ben değilim, çıkar
          </button>
          <button
            type="button"
            onClick={onDismissNotice}
            aria-label="Kapat"
            className="min-h-[40px] min-w-[40px] rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

interface AccessGateProps {
  access: AccessState;
  problem: string | null;
  role: PeerRole;
  onRetry: () => void;
  onExit?: () => void;
}

/** Covers the screen until the server lets this device into the room. */
export function AccessGate({ access, problem, role, onRetry, onExit }: AccessGateProps) {
  if (access === 'granted') return null;
  // The first answer usually comes within a moment; no need to flash a screen for it.
  if (access === 'checking') return null;

  const approver = role === 'board' ? 'öğretmen tabletinde' : 'tahtada';
  return (
    <div className="absolute inset-0 z-[65] flex items-center justify-center bg-slate-900/80 backdrop-blur-sm p-6">
      <div className="w-full max-w-md rounded-2xl bg-white text-slate-900 shadow-2xl p-6 text-center">
        {access === 'pending' ? (
          <>
            <Loader2 className="w-8 h-8 mx-auto text-sky-600 animate-spin" />
            <h2 className="mt-3 text-lg font-semibold">Onay bekleniyor</h2>
            <p className="mt-2 text-sm text-slate-600">
              Bu cihazın bağlanması için {approver} &ldquo;Kabul et&rdquo;e basılması gerekiyor. QR kodu tahtadan
              okutursanız onaya gerek kalmaz.
            </p>
          </>
        ) : (
          <>
            <ShieldAlert className="w-8 h-8 mx-auto text-rose-600" />
            <h2 className="mt-3 text-lg font-semibold">Bağlanılamadı</h2>
            <p className="mt-2 text-sm text-slate-600">{problem || 'Bu odaya bağlanılamadı.'}</p>
          </>
        )}
        <div className="mt-5 flex items-center justify-center gap-2">
          {onExit && (
            <button
              type="button"
              onClick={onExit}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-sm font-medium"
            >
              Ana sayfa
            </button>
          )}
          {access === 'denied' && (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[44px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold"
            >
              Tekrar dene
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface DeviceListProps {
  devices: TrustedDeviceInfo[];
  peers: ConnectedPeer[];
  selfId: string;
  isOwner: boolean;
  onRevoke: (clientId: string) => void;
}

/** Devices allowed into the room, with a button to remove the ones that should not be there. */
export function DeviceList({ devices, peers, selfId, isOwner, onRevoke }: DeviceListProps) {
  if (devices.length === 0) return null;
  const online = new Set(peers.map((p) => p.clientId));
  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3">
      <div className="text-xs font-semibold text-slate-700">Odaya izinli cihazlar</div>
      <ul className="mt-2 divide-y divide-slate-100">
        {devices.map((d) => {
          const canRemove = d.clientId !== selfId && (!d.owner || isOwner);
          return (
            <li key={d.clientId} className="py-2 flex items-center gap-2 text-sm">
              <RoleIcon role={d.role} className="w-4 h-4 text-slate-500 shrink-0" />
              <span className="flex-1 min-w-0 truncate text-slate-800">
                {d.deviceLabel}
                {d.clientId === selfId ? ' (bu cihaz)' : ''}
              </span>
              <span
                className={`text-[11px] whitespace-nowrap ${online.has(d.clientId) ? 'text-emerald-600' : 'text-slate-400'}`}
              >
                {online.has(d.clientId) ? 'bağlı' : 'bağlı değil'}
              </span>
              {canRemove && (
                <button
                  type="button"
                  onClick={() => onRevoke(d.clientId)}
                  className="min-h-[36px] px-2.5 rounded-lg text-rose-700 hover:bg-rose-50 text-xs font-semibold"
                >
                  Çıkar
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
