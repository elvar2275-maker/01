export function LogicGuide() {
  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
      <div className="space-y-1.5 max-w-3xl">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
          Güncellenmiş Piramit 1.30 Tarama Mantığı
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Tarama motoru, 2.5 Üst oranı ~1.30 seviyesinde açılan karşılaşmaları “3 gol riski”
          gerekçesiyle otomatik olarak eleyen eski filtreyi kaldırdı. Güncel karar ağacı aşağıdaki
          dört temel ilkeyle çalışır:
        </p>
      </div>

      <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
        <div className="py-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            01. 2.5 Üst ~1.30 = Banko 1.5 Üst Sinyali
          </div>
          <div className="md:col-span-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Bir bahis bürosu 2.5 Üst (en az 3 gol) seçeneğine doğrudan 1.25–1.38 bandında oran
            açıyorsa, maçta en az 2 gol çıkmasını (1.5 Üst) piyasa matematiksel olarak banko
            bekliyor demektir. Bu maçlar elenmez; aksine hem 1.30 oranlı doğrudan{' '}
            <strong className="text-slate-900 dark:text-white">2.5 Üst piramit adayı</strong> hem
            de kombine için{' '}
            <strong className="text-slate-900 dark:text-white">en güçlü 1.5 Üst referansı</strong>{' '}
            olarak öne çıkarılır.
          </div>
        </div>

        <div className="py-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            02. İki Taraflı ve Aktif Maç Tarama
          </div>
          <div className="md:col-span-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Tek takımın kapanıp 1-0 skora yattığı kısır maçlar yerine, iki takımın da gol atma ve
            pozisyon verme eğilimi yüksek (KG Var yüzdesi yüksek, maç başı gol ortalaması 2.65+)
            aktif karşılaşmalar taranır. İki taraflı hücum akışı, hem 1.5 Üst hem 2.5 Üst
            basamaklarında tutarlılığı artırır.
          </div>
        </div>

        <div className="py-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            03. Esnek Bant ve Bileşik Piramit
          </div>
          <div className="md:col-span-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Varsayılan tarama bandı <span className="font-mono-tabular">1.20 – 1.42</span>{' '}
            arasındadır. İsterseniz doğrudan 1.30 tekli seçimle ilerleyebilir, isterseniz iki adet
            ~1.14 oranlı Banko 1.5 Üst maçını Kupon alanından birleştirip{' '}
            <span className="font-mono-tabular">1.14 × 1.14 = 1.30</span> basamağı
            oluşturabilirsiniz.
          </div>
        </div>

        <div className="py-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            04. Tek Taraflı Baskı, Taraf Golü, Kırmızı Kart ve Korner
          </div>
          <div className="md:col-span-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Geride kalan veya puan arayan taraf yoğun baskı kurduğunda ya da rakipte{' '}
            <strong className="text-red-600 dark:text-red-400">kırmızı kart</strong> çıktığında,
            taraf golü (0.5/1.5 Üst) veya bloklanan şutlar üzerinden{' '}
            <strong className="text-slate-900 dark:text-white">Korner Üst</strong> (~1.30 bandı)
            sinyali üretilir. Taraf golü önerilerinde kadro ve sakat/cezalı analizi de kontrol
            edilir.
          </div>
        </div>

        <div className="py-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            05. Altın Fırsat &amp; Value Kalite Filtresi
          </div>
          <div className="md:col-span-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            <strong className="text-amber-700 dark:text-amber-400">ALTIN FIRSAT</strong> etiketi
            tek başına yüksek oran veya oran-model farkına verilmez (büronun yüksek oran açması
            genelde risk/lig farkı işaretidir). Altın Fırsat için Value tarafında{' '}
            <span className="font-mono-tabular">≥ %62</span> kalibre ihtimal,{' '}
            <span className="font-mono-tabular">1.22–1.75</span> ideal oran bandı,{' '}
            <span className="font-mono-tabular">≤ 1.18x</span> gerçekçi makas ve{' '}
            <strong className="text-slate-900 dark:text-white">
              saha/xG/arşiv verilerinden bağımsız çoklu onay
            </strong>{' '}
            aranır; zayıf/yüksek riskli oranlar (<span className="font-mono-tabular">&lt; %38</span>{' '}
            veya <span className="font-mono-tabular">&gt; 3.60</span>) elenir. xG Gol Borcu için
            gerçekçi Opta ölçeğinde <span className="font-mono-tabular">+0.65</span> (ve zayıf
            sürpriz takım olmaması), Korner için <span className="font-mono-tabular">≥ %72</span>{' '}
            + İddaa destekli hat, Sarı Kart için ise atanmış hakem verisi +{' '}
            <span className="font-mono-tabular">≥ %72</span> şartı uygulanır.
          </div>
        </div>
      </div>
    </section>
  );
}
