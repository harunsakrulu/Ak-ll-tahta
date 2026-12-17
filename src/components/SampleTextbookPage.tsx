import { useState } from 'react';

interface SampleTextbookPageProps {
  pageNumber: number;
}

const BIOLOGY_IMAGE = `${import.meta.env.BASE_URL}src/assets/images/textbook_biology_cell_1797438651640.jpg`;
const PHYSICS_IMAGE = `${import.meta.env.BASE_URL}src/assets/images/textbook_physics_optics_1797438654801.jpg`;

/**
 * Fixed 1280x800 (16:10) canonical textbook page.
 * Rendered at exact pixel dimensions and uniformly scaled by SynchronizedStage so
 * every word, diagram, and answer line sits at the identical (x, y) normalized coordinate
 * across iPad, split-screen preview, and 4K Smartboard displays.
 */
export function SampleTextbookPage({ pageNumber }: SampleTextbookPageProps) {
  const [bioError, setBioError] = useState(false);
  const [physError, setPhysError] = useState(false);

  if (pageNumber === 1) {
    return (
      <div className="w-[1280px] h-[800px] bg-white text-slate-900 px-[56px] py-[44px] flex flex-col justify-between select-none pointer-events-none overflow-hidden">
        <div className="flex items-baseline justify-between border-b border-slate-200 pb-[12px]">
          <div className="flex items-center gap-[12px]">
            <span className="text-[16px] font-semibold text-sky-700">
              Ünite 2 · Hücre Yapısı
            </span>
            <span className="text-slate-300">/</span>
            <span className="text-[15px] text-slate-500">
              9. Sınıf Biyoloji Ders Kitabı
            </span>
          </div>
          <span className="font-mono-tabular text-[15px] text-slate-400">
            Sayfa 42
          </span>
        </div>

        <div className="my-[16px]">
          <h2 className="text-[30px] leading-[1.2] font-bold tracking-tight text-slate-900">
            Ökaryot Bitki Hücresinin Yapısı ve Organeller
          </h2>
          <p className="mt-[8px] text-[16px] leading-[1.55] text-slate-600 max-w-[1080px]">
            Bitki hücreleri, selüloz yapılı hücre duvarı, geniş merkezi koful ve fotosentez
            gerçekleştiren kloroplast organelleri ile hayvan hücrelerinden ayrılır. Aşağıdaki
            şemada numaralandırılan yapıları kalemle işaretleyip adlandırınız.
          </p>
        </div>

        <div className="grid grid-cols-12 gap-[32px] flex-1 min-h-0 items-center">
          <div className="col-span-7 h-[520px] flex items-center justify-center rounded-[16px] border border-slate-200 bg-white p-[12px] overflow-hidden">
            {!bioError ? (
              <img
                src={BIOLOGY_IMAGE}
                alt="Bitki hücresi kesit diyagramı"
                referrerPolicy="no-referrer"
                onError={() => setBioError(true)}
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-slate-50 text-slate-500 text-[16px]">
                Bitki Hücresi Diyagramı
              </div>
            )}
          </div>

          <div className="col-span-5 h-[520px] flex flex-col justify-between py-[4px]">
            <div className="space-y-[16px]">
              <p className="text-[17px] font-semibold text-slate-800">
                Etkinlik 2.1 — Organel Eşleştirme
              </p>
              {[
                '1. Selüloz yapılı koruyucu duvar:',
                '2. Su ve atık depolayan merkezi yapı:',
                '3. Fotosentez merkezi (yeşil organel):',
                '4. Hücrenin enerji santrali:',
                '5. Genetik bilgiyi yöneten merkez:',
              ].map((label) => (
                <div key={label} className="space-y-[4px]">
                  <div className="text-[15px] leading-[1.35] text-slate-700">{label}</div>
                  <div className="border-b border-dashed border-slate-300 h-[28px]" />
                </div>
              ))}
            </div>

            <div className="rounded-[12px] bg-slate-50 border border-slate-200 p-[16px]">
              <p className="text-[14px] text-slate-600 leading-[1.45]">
                <strong className="text-slate-900">Sınıf Sorusu:</strong> Kloroplast ve mitokondri
                organellerinin ortak yapısal özellikleri nelerdir?
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (pageNumber === 2) {
    return (
      <div className="w-[1280px] h-[800px] bg-white text-slate-900 px-[56px] py-[44px] flex flex-col justify-between select-none pointer-events-none overflow-hidden">
        <div className="flex items-baseline justify-between border-b border-slate-200 pb-[12px]">
          <div className="flex items-center gap-[12px]">
            <span className="text-[16px] font-semibold text-sky-700">
              Ünite 4 · Optik ve Kırılma
            </span>
            <span className="text-slate-300">/</span>
            <span className="text-[15px] text-slate-500">
              10. Sınıf Fizik Ders Kitabı
            </span>
          </div>
          <span className="font-mono-tabular text-[15px] text-slate-400">
            Sayfa 118
          </span>
        </div>

        <div className="my-[16px] flex items-end justify-between gap-[24px]">
          <div>
            <h2 className="text-[30px] leading-[1.2] font-bold tracking-tight text-slate-900">
              Işığın Cam Prizmada Kırılması ve Sapma Açısı
            </h2>
            <p className="mt-[6px] text-[16px] leading-[1.5] text-slate-600">
              Beyaz ışık prizmadan geçerken dalga boyuna göre farklı açılarla kırılır; en az kırmızı,
              en fazla mor ışık sapmaya uğrar.
            </p>
          </div>
          <div className="shrink-0 rounded-[12px] border border-slate-200 bg-slate-50 px-[18px] py-[10px] font-mono-tabular text-[17px] text-slate-800">
            n₁ · sin(θ₁) = n₂ · sin(θ₂)
          </div>
        </div>

        <div className="grid grid-cols-12 gap-[32px] flex-1 min-h-0 items-stretch">
          <div className="col-span-7 h-[520px] flex items-center justify-center rounded-[16px] border border-slate-200 bg-white p-[12px] overflow-hidden">
            {!physError ? (
              <img
                src={PHYSICS_IMAGE}
                alt="Işığın cam prizmada kırılması şeması"
                referrerPolicy="no-referrer"
                onError={() => setPhysError(true)}
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-slate-50 text-slate-500 text-[16px]">
                Optik Prizma Diyagramı
              </div>
            )}
          </div>

          <div className="col-span-5 h-[520px] flex flex-col rounded-[16px] border border-slate-200 bg-slate-50/60 p-[22px]">
            <p className="text-[18px] font-semibold text-slate-900">
              Örnek Soru 4.7
            </p>
            <p className="mt-[10px] text-[15px] text-slate-600 leading-[1.55]">
              Tepe açısı 60° olan cam prizmaya (n = √2) hava ortamından θ₁ = 45° gelme açısıyla
              gönderilen tek renkli ışının izlediği yolu ve toplam sapma açısı δ değerini bulunuz.
            </p>
            <div className="mt-[18px] pt-[14px] border-t border-slate-200 flex-1 flex flex-col">
              <span className="text-[13px] font-medium text-slate-400">
                Çözüm Alanı (Kalemle yazınız)
              </span>
              <div className="flex-1 mt-[10px] rounded-[12px] border border-dashed border-slate-300 bg-white/85" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-[1280px] h-[800px] bg-white text-slate-900 px-[56px] py-[44px] flex flex-col justify-between select-none pointer-events-none overflow-hidden">
      <div className="flex items-baseline justify-between border-b border-slate-200 pb-[12px]">
        <div className="flex items-center gap-[12px]">
          <span className="text-[16px] font-semibold text-sky-700">
            Ünite 3 · Dik Üçgen ve Trigonometri
          </span>
          <span className="text-slate-300">/</span>
          <span className="text-[15px] text-slate-500">
            11. Sınıf Matematik Uygulama Sayfası
          </span>
        </div>
        <span className="font-mono-tabular text-[15px] text-slate-400">
          Sayfa 76
        </span>
      </div>

      <div className="grid grid-cols-12 gap-[36px] flex-1 min-h-0 mt-[24px]">
        <div className="col-span-5 flex flex-col justify-between">
          <div>
            <h2 className="text-[28px] leading-[1.2] font-bold tracking-tight text-slate-900">
              Uygulama 3.4 — Öklid ve Trigonometrik Oranlar
            </h2>
            <p className="mt-[14px] text-[16px] text-slate-600 leading-[1.55]">
              Şekildeki ABC dik üçgeninde [AH] ⊥ [BC], |BH| = 4 cm ve |HC| = 9 cm olarak
              verilmiştir.
            </p>
            <ul className="mt-[16px] space-y-[10px] text-[15px] text-slate-700">
              <li>a) Yükseklik h = |AH| uzunluğunu hesaplayınız.</li>
              <li>b) |AB| ve |AC| dik kenar uzunluklarını bulunuz.</li>
              <li>c) tan(B) ve sin(C) oranlarını yazınız.</li>
            </ul>
          </div>

          <div className="rounded-[16px] border border-slate-200 bg-slate-50 p-[16px]">
            <svg viewBox="0 0 320 190" className="w-full h-auto">
              <polygon
                points="40,160 280,160 114,42"
                fill="#F8FAFC"
                stroke="#0F172A"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <line
                x1="114"
                y1="42"
                x2="114"
                y2="160"
                stroke="#0284C7"
                strokeWidth="1.8"
                strokeDasharray="5 4"
              />
              <rect
                x="114"
                y="148"
                width="12"
                height="12"
                fill="none"
                stroke="#0284C7"
                strokeWidth="1.5"
              />
              <text x="108" y="32" fontSize="14" fontWeight="600" fill="#0F172A">A</text>
              <text x="24" y="168" fontSize="14" fontWeight="600" fill="#0F172A">B</text>
              <text x="286" y="168" fontSize="14" fontWeight="600" fill="#0F172A">C</text>
              <text x="109" y="178" fontSize="13" fontWeight="600" fill="#0284C7">H</text>
              <text x="122" y="106" fontSize="13" fontWeight="600" fill="#0284C7">h</text>
              <text x="68" y="177" fontSize="12" fill="#475569">4 cm</text>
              <text x="186" y="177" fontSize="12" fill="#475569">9 cm</text>
            </svg>
          </div>
        </div>

        <div className="col-span-7 flex flex-col rounded-[16px] border border-slate-200 p-[22px]">
          <span className="text-[14px] font-medium text-slate-400">
            Tahta Çözüm Alanı
          </span>
          <div
            className="flex-1 mt-[12px] rounded-[12px]"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(148,163,184,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.18) 1px, transparent 1px)',
              backgroundSize: '32px 32px',
            }}
          />
        </div>
      </div>
    </div>
  );
}
