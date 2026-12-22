# Canlı algı araştırması — GPT-6.3 Astra vs Claude (22.12.2026)

Soru: GPT-6.3 Astra "görme ve duymaya" kavuştu. Claude'da durum ne, ve claudedive
sürekli screenshot alarak Skydive kadar iyi olabilir mi?

## 1. GPT-6.3 Astra gerçekte ne yapıyor

- 11.12.2026'da çıktı. Ses ve videoyu **modelin kendisi** algılıyor (transkript /
  kare çıkarma aracı yok): ton, arka plan sesi, sesi ekrandaki olayla eşleme.
- Ama bu **kayıtlı dosya** üzerinden: Responses API'de sunucu tarafı `video_read`
  aracı, `input_video_reference` (Files API, ≤512 MB MP4/WebM). Model önemli bir anı
  duyunca `video_read`'i dar bir zaman aralığıyla tekrar çağırıp o saniyeleri daha
  yüksek fps ile izliyor ("zoom in time").
- **Canlı akış yok:** Realtime API ve Assistants Astra'yı desteklemiyor; canlı
  yayın desteklenmiyor.
- Bu maddeler Astra'nın API'si içindir. Skydive ise başka bir modelle canlı video kullanıyor (bölüm 2). "Ekran kaydı" = bir kez kaydedip yüklediğin dosya
  (ör. "görevi bir kez kamerada yap, model öğrensin").
- Maliyet: ~$0.40/dk video (API), ses 20 token/sn. 24 saate kadar "persistent mode".

## 2. Skydive'ın kendisi nasıl görüyor

> **Düzeltme (22.12.2026).** Burada "Skydive de video izlemiyor" yazıyordu. Yanlıştı: yalnızca yerel `@oai/sky` paketine
> bakılarak varılmış bir sonuçtu.

Yayımlanan bilgilere göre 14.12.2026'da çıkan Skydive, tüm masaüstünün **sürekli videosunu** ve ham mikrofon sesini
GPT-6.1 Terra'ya akıtıyor
([Developers Digest](https://www.developersdigest.tech/blog/openai-skydive-realtime-computer-use-developer-guide-2026),
[mlllm.io](https://mlllm.io/articles/4078-openai-unveils-skydive-continuous-video-stream-replaces-screenshots-for-computer-control/);
üçüncü taraf kaynaklar). Yerelde gördüğümüz `@oai/sky` paketinde UI Automation ağacı + diff, SendInput ve
Windows.Graphics.Capture da var. claudedive yalnızca bu ikinci yolu izliyor: metin ağacı, diff ve kod modu.

## 3. Claude'da en güncel durum

| Konu | Durum |
|---|---|
| Girdi modaliteleri (Opus 5.5, Fable 5.1) | metin, görsel, dosya. **Ses ve video girdisi yok.** |
| Realtime ses API'si | Yok (topluluk: STT → Claude → TTS zinciri) |
| Computer use API | `computer_toolset_20260801` (GA, beta başlığı yok), 17 araç: screenshot, zoom, tıklamalar, drag, type, key, hold_key, wait… **Batch actions**: tek yanıtta birden çok eylem; son sonuca screenshot iliştirilebilir. Görüntü ≤2576 px uzun kenar. Video/akış/ekran-diff yok. Doküman: "gerçek zamanlı etkileşim için yavaş olabilir". |
| Background computer use (2.9.2026, Cowork + Claude Code) | Araç hiyerarşisi: MCP → Bash → bağlayıcılar → tarayıcı → **ekran en son**. İmleci ele geçirmeyen mod yalnız macOS 15+; Windows'ta görünür ekranı sürüyor. |
| Canlı ekran akışı isteği | [anthropics/claude-code#117751](https://github.com/anthropics/claude-code/issues/117751) (16.12.2026): açık, backlog, Anthropic yanıtı yok. Yorum: bugün adım başı 2–5 sn, istenen ~1–2 fps. |

## 4. Sonuç

Fark gerçek: Skydive'ın modeli canlı video ve ses alıyor, Claude almıyor. Hareket ve ses gerektiren işlerde claudedive
onun yerini tutmaz. Sıradan uygulama, form ve web işlerinde ise darboğaz **algı döngüsünün gecikmesi**; orada algıyı **olay güdümlü**
yapıp modele yalnız değişeni gönderebiliriz. "Sürekli screenshot" yerine:

1. **UIA olay aboneliği** (helper): `StructureChanged`, `PropertyChanged`
   (Name/Value/Toggle), `FocusChanged`, `WindowOpened/Closed`. Helper olayları
   kuyruğa alır; model metin delta'sı görür, görüntü istemez.
2. **Yerel sürekli yakalama + değişim tespiti**: Windows.Graphics.Capture ile
   pencereyi yerelde ~10–30 fps izle, kirli bölge / piksel farkı hesapla. Modele
   kare değil sinyal gider: "bölge (x,y,w,h) değişti, ekran 400 ms'dir sabit".
3. **`wait_for_change` aracı**: kör `wait` + screenshot yerine "şu eleman/bölge
   değişene ya da ekran durulana kadar bekle (timeout)". Döngü sayısını en çok bu
   düşürür.
4. **Halka tampon (son N sn)**: Astra'nın "önemli saniyeleri tekrar izle" fikrinin
   bizdeki karşılığı — gerektiğinde değişim anlarından 3–6 anahtar kare çıkarıp
   tek mesajda çoklu görsel olarak gönder (Claude çoklu görseli destekliyor).
5. **Gözcü/planlayıcı ayrımı**: ucuz hızlı model (Haiku 4.5) kareleri/olayları
   süzer, Opus yalnız karar anında çağrılır.
6. **Ses**: yerel STT (Windows Speech / whisper.cpp) ile sesli komut ve sistem
   sesinden transkript. Ton/ses-olay eşlemesi (Astra'nın yaptığı) Claude'da yok —
   bunu dürüstçe sınır olarak yazıyoruz.
7. **Zaten var olanlar**: `run_script` (kod modu, çok adımı tek turda), AX diff,
   batch eylemler. Bunlar korunur; screenshot "son çare" olur (Anthropic'in kendi
   hiyerarşisiyle aynı).

## 5. Önerilen sonraki PR: `feat/event-perception`

- `helper/Watch.cs`: UIA event handler'ları + WGC frame pool, dirty-rect/hash diff,
  olay kuyruğu (JSON-lines `watch_start` / `watch_poll` / `watch_stop`).
- MCP araçları: `wait_for_change({window, element?, region?, settle_ms, timeout_ms})`,
  `get_recent_events({since})`, `get_keyframes({seconds, max})`.
- risk.ts: hepsi Tier A (salt okuma); keyframe'ler `out/`'a, asla commit yok.
- Ölçüt: görev başına screenshot sayısı, adım başı süre, toplam token — mevcut
  sürümle karşılaştırmalı benchmark.

## Kaynaklar

- https://interestingengineering.com/ai-robotics/openai-gpt-6-3-astra-native-audio-video
- https://flaviocopes.com/gpt-6-3-astra/
- https://www.the-ai-corner.com/p/gpt-6-3-astra-screen-recording-automation-playbook
- https://www.mindstudio.ai/blog/gpt-63-astra-pricing-access
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool
- https://ecorpit.com/claude-computer-use-toolset-20260801-migration-breaking-changes-2026/
- https://aitoolsreview.co.uk/insights/claude-background-computer-use
- https://www.orcarouter.ai/blog/claude-opus-5-5-multimodal
- https://github.com/anthropics/claude-code/issues/117751

Not: Astra ve modalite bilgilerinin bir kısmı üçüncü taraf yazılardan; resmi kaynak
olan yalnız Anthropic dokümanı ve GitHub issue'su.

## 6. Ölçüm — gecikme bugün nereye gidiyor (22.12.2026, bu makine)

| Adım | Süre | Not |
|---|---|---|
| helper `list_windows` (soğuk / sıcak) | 124 ms / 1 ms | darboğaz değil |
| helper `get_window_state` full / diff | 192 / 88 ms | **her çağrı screenshot iliştiriyor**: AX metni 8.5k karakter, screenshot 147k karakter |
| helper `screenshot` | 52–60 ms | yakalama hızlı; pahalı olan modele göndermek |
| `claude -p` soğuk başlangıç → init | ~6.4 s | bunun ~2 s'i SessionStart hook'ları; uygulama her görevde bunu ödüyor |
| Opus tek tur ("ok") | ~2.2 s API | adım başı taban maliyet; büyük bağlamla artar |

Sonuç: yerel taraf (UIA, input, yakalama) zaten ms düzeyinde. Gecikme (1) her görevde
CLI'yi soğuk başlatmaktan, (2) her gözlemde gereksiz screenshot göndermekten,
(3) tur sayısından ve (4) model adım süresinden geliyor. İlk üçü tamamen mühendislik;
dördüncüsü kısmen (efor seviyesi, model yönlendirme, fast mode).

## 7. Sonuç — `feat/low-latency` (22.12.2026)

> Bu tablo güvenlik değişikliklerinden önceki koda ait ve örneklem küçük (5–10 koşu). "15.1 → 5.0 s" soğuk başlangıcı
> sıcak başlangıçla karşılaştırıyor; soğuktan soğuğa fark 15.1 → 7.5 s idi. Güncel ölçümler ve her koşunun sayıları:
> [`bench/results/`](../bench/results/).

`npm run bench`: 5 sabit görev (pencere başlığı okuma, Hesap Makinesi, Not Defteri'ne yazma, Chrome'da
example.com, Ayarlar > Hakkında). Başarı modelin beyanıyla değil ekrandaki durumla doğrulanıyor. Görev başı
ortalamalar, Opus 5.5:

| profil | başarı | ort. s | medyan s | araç çağrısı | model turu | screenshot | girdi token | $ |
|---|---|---|---|---|---|---|---|---|
| baseline (Claude Code varsayılanı, soğuk) | 5/5 | 15.1 | 14.0 | 4.2 | 5.4 | 4/5 görev | 189k | 0.216 |
| fast, soğuk | 5/5 | 7.5 | 6.3 | 1.6 | 2.6 | 0 | 26k | 0.045 |
| **fast, sıcak (uygulamanın yaptığı)** | **10/10** | **5.0** | **4.3** | 1.4 | 2.4 | 0 | 20k | 0.025 |
| fast, sıcak, Sonnet | 5/5 | 4.6 | 4.0 | 1.0 | 2.0 | 0 | 16k | 0.018 |
| fast, sıcak, Opus effort=low | 5/5 | 5.8 | 4.3 | 1.4 | 2.4 | 0 | 20k | 0.026 |
| fast, sıcak, Haiku | 5/5 | 21.5 | 14.9 | 5.0 | 6.0 | 2 | 65k | 0.026 |

Uygulamada canlı ölçüm: komut çubuğuna yazıp Enter'dan cevaba kadar ardışık iki görev 4.6 s ve 4.0 s.

**Ne kazandırdı (büyükten küçüğe):**
1. Ajan profili (`app/profile.cjs` "fast"): Claude Code'un kodlama ajanı istemi yerine masaüstü istemi; yalnız
   claudedive-ui MCP'si (`--strict-mcp-config`), yerleşik araç yok (`--tools ""`), yalnız proje ayarları (guard
   hook korunur). 167 → 15 araç, 33k → 7k sistem token'ı. Araçlar artık "ertelenmiş" değil, ToolSearch turu yok.
   CLI açılışı 6.4 s → 1.4 s.
2. Sıcak süreç: uygulama bir sonraki ajanı önceden başlatır (stream-json stdin), Enter'da açılış maliyeti ~0.
3. Screenshot varsayılan değil: ağaç pencereyi anlatabiliyorsa görüntü gitmez (gözlem başı ~147k karakter tasarruf).
4. Yerel durulma tespiti (`helper/Watch.cs`): sabit 800 ms yerine 64×40 ekran imzasıyla "değişti/duruldu"
   (~300 ms). `wait_for_change` (until_text dahil; metin gelmiyor ve pencere 1.5 s duruyorsa erken döner).
5. Sistem olayları (`helper/Events.cs`, WinEvent hook'ları): diyalog/pencere açıldı-kapandı, başlık değişti —
   her araç sonucunun sonuna eklenir; modelin tekrar bakmasına gerek kalmaz.
6. Model artık tipik görevi tek `run_script` + tek cevap turuyla bitiriyor (2 tur).

**Yol üstünde bulunan ve düzeltilen hatalar:**
- Windows 11 Not Defteri sentetik tuş akışını asenkron işleyip ilk kelimeden sonrasını bozuyordu
  ("hello world" → "hello ddddd"). Artık 3+ karakter atomik yapıştırılıyor: pano gecikmeli render ile ödünç
  alınıyor, hedef okuduğu an kullanıcının metni geri konuyor, Win+V geçmişine/buluta düşmüyor; panoda resim/dosya
  varsa dokunulmuyor ve tuşla yazılıyor; şifreler asla panoya gitmiyor. Tuşla yazım da hedefin klavye düzenine
  göre gerçek tuş vuruşu + ölü tuş (^ ` ´) tarifiyle sağlamlaştırıldı.
- `list_windows` filtresi sınıf adına da bakıyordu: "chrome" her Chromium/Electron penceresine
  (`Chrome_WidgetWin_1`: ChatGPT, VS Code…) eşleşiyordu. Artık yalnız başlık/uygulama (sınıf yalnız tam eşleşme).
- Chromium/Electron erişilebilirlik ağacını ilk sorgudan sonra kuruyor; ilk okuma boş gelip gereksiz
  screenshot'a düşüyordu. Helper kısa aralıkla yeniden okuyor.
- `query` ile okunan durumda başlıkta gösterilen odaklı eleman adreslenemiyordu; düzeltildi.

**Kalan süre nerede:** görev başı ~5 s'nin ~3.5 s'si model (2 tur × ~1.5 s, Opus'un kendi gecikmesi), ~1.5 s
araç (çoğu uygulamanın açılması). Model turunun altına inmek modelin hızına bağlı; buradaki tek kaldıraç daha
az tur. Haiku daha çok adım attığı için yavaş; Sonnet Opus kadar hızlı ve yarı fiyat.

**Skydive ile karşılaştırma (elle):** Skydive komut kutusuna sentetik girdiyi bilerek reddediyor (T4 savunması),
bu yüzden otomatik ölçülemez ve ölçmeye çalışmıyoruz. Adil karşılaştırma için aynı 5 görevi Skydive'a elle yazıp
Enter'dan cevaba kadar kronometreyle ölçün; claudedive tarafı için `npm run bench -- --label x --warm` aynı
şeyi ölçer. Not: Astra'nın ses/video algısı gerektiren işler (ton, sesi ekrandaki olayla eşleme, hareket takibi)
bu karşılaştırmanın dışında — Claude'da o yetenek yok.
