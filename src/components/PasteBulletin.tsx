import { useState, type FormEvent } from 'react';
import { FileText } from 'lucide-react';

interface PasteBulletinProps {
  onParsedMatches: (rawText: string) => Promise<void>;
  isParsing: boolean;
  error: string | null;
}

export function PasteBulletin({ onParsedMatches, isParsing, error }: PasteBulletinProps) {
  const [rawText, setRawText] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rawText.trim() || isParsing) return;
    await onParsedMatches(rawText);
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
      <div className="space-y-1.5">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
          Bülten veya Oran Listesi Yapıştır
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
          Nesine, Bilyoner, İddaa, Mackolik veya Flashscore üzerinden kopyaladığınız maç ve oran
          satırlarını doğrudan buraya yapıştırın. Motor tüm karşılaşmaları ayrıştırır; 2.5 Üst oranı
          ~1.30 açılan maçları elemeden hem 2.5 Üst adayı hem de banko 1.5 Üst sinyali olarak
          tarayıcıya ekler.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <textarea
          rows={9}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder={`Örnek format:\n20:00 Bayern Münih - Augsburg | 1.5 Üst: 1.09 | 2.5 Üst: 1.30 | KG Var: 1.65\n21:45 PSV - Utrecht | 1.5 Üst: 1.11 | 2.5 Üst: 1.33 | KG Var: 1.52\n19:00 Kasımpaşa - Eyüpspor | 1.5 Üst: 1.28 | 2.5 Üst: 1.85 | KG Var: 1.60`}
          className="w-full p-4 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 dark:focus:border-emerald-500"
        />

        {error && (
          <div className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-lg px-3.5 py-2.5">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" />
            <span>Serbest metin, tablo kopyası veya satır bazlı oran formatı desteklenir.</span>
          </span>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setRawText('')}
              disabled={!rawText || isParsing}
              className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-40 cursor-pointer"
            >
              Temizle
            </button>
            <button
              type="submit"
              disabled={!rawText.trim() || isParsing}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-700/50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {isParsing ? 'Bülten Çözümleniyor...' : 'Bülteni Çözümle ve Tara'}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
