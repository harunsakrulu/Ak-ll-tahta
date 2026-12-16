import { useState } from 'react';
import { ArrowLeft, QrCode } from 'lucide-react';
import { formatRoomCode, PairingModal } from './PairingModal';
import { SmartboardView } from './SmartboardView';
import { TabletWorkspace } from './TabletWorkspace';

interface DualPreviewWorkspaceProps {
  roomCode: string;
  onExit: () => void;
  onSwitchSingle: (role: 'tablet' | 'board') => void;
}

export function DualPreviewWorkspace({
  roomCode,
  onExit,
  onSwitchSingle,
}: DualPreviewWorkspaceProps) {
  const [showQr, setShowQr] = useState(false);

  return (
    <div className="flex flex-col h-full w-full bg-[#E8ECF2] overflow-hidden">
      {/* Top Bar explaining live WebSocket dual-screen test */}
      <div className="shrink-0 bg-slate-900 text-white px-4 py-2.5 flex items-center justify-between gap-4 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onExit}
            className="min-h-[36px] px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Ana Sayfa</span>
          </button>
          <div className="text-xs sm:text-sm font-medium whitespace-nowrap">
            <span>Canlı Çift Ekran Testi</span>
            <span className="mx-2 text-white/30" aria-hidden="true">·</span>
            <span className="text-slate-300">
              Solda tablette çizdiğiniz veya açtığınız kitap sağda akıllı tahtaya anında yansır
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono-tabular text-xs text-sky-300 mr-1 whitespace-nowrap">
            Oda {formatRoomCode(roomCode)}
          </span>
          <button
            type="button"
            onClick={() => onSwitchSingle('tablet')}
            className="min-h-[34px] px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium whitespace-nowrap transition-colors"
          >
            Tam Ekran Tablet
          </button>
          <button
            type="button"
            onClick={() => onSwitchSingle('board')}
            className="min-h-[34px] px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium whitespace-nowrap transition-colors"
          >
            Tam Ekran Tahta
          </button>
          <button
            type="button"
            onClick={() => setShowQr(true)}
            className="min-h-[34px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Gerçek iPad Bağla</span>
          </button>
        </div>
      </div>

      {/* Live Side-by-Side Split: Real Tablet Client (left) + Real Smartboard Client (right) */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2 p-2">
        <div className="lg:col-span-7 min-h-0 rounded-xl overflow-hidden border border-slate-300 shadow-sm">
          <TabletWorkspace roomCode={roomCode} compact />
        </div>
        <div className="lg:col-span-5 min-h-0 rounded-xl overflow-hidden border border-slate-700 shadow-sm">
          <SmartboardView roomCode={roomCode} compact />
        </div>
      </div>

      {showQr && (
        <PairingModal
          roomCode={roomCode}
          targetRole="tablet"
          onClose={() => setShowQr(false)}
        />
      )}
    </div>
  );
}
