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
- Hiçbir kaynak Astra'nın computer_use / Codex / Skydive'da ekranı canlı video
  olarak izlediğini söylemiyor. "Ekran kaydı" = bir kez kaydedip yüklediğin dosya
  (ör. "görevi bir kez kamerada yap, model öğrensin").
- Maliyet: ~$0.40/dk video (API), ses 20 token/sn. 24 saate kadar "persistent mode".

## 2. Skydive'ın kendisi nasıl görüyor (kendi tersine mühendisliğimiz)

`@oai/sky`: UI Automation ağacı (indeksli elemanlar + **diff**), SendInput,
Windows.Graphics.Capture ile görüntü. Yani Skydive de video izlemiyor; hızını
**metin tabanlı AX ağacı + diff** ve kod modundan (`cua_repl`) alıyor. claudedive bu
mimariyi zaten kopyalıyor (`helper/Tree.cs` diff, `run_script`).

## 3. Claude'da en güncel durum

| Konu | Durum |
|---|---|
| Girdi modaliteleri (Opus 5.5, Fable 5.1) | metin, görsel, dosya. **Ses ve video girdisi yok.** |
| Realtime ses API'si | Yok (topluluk: STT → Claude → TTS zinciri) |
| Computer use API | `computer_toolset_20260801` (GA, beta başlığı yok), 17 araç: screenshot, zoom, tıklamalar, drag, type, key, hold_key, wait… **Batch actions**: tek yanıtta birden çok eylem; son sonuca screenshot iliştirilebilir. Görüntü ≤2576 px uzun kenar. Video/akış/ekran-diff yok. Doküman: "gerçek zamanlı etkileşim için yavaş olabilir". |
| Background computer use (2.9.2026, Cowork + Claude Code) | Araç hiyerarşisi: MCP → Bash → bağlayıcılar → tarayıcı → **ekran en son**. İmleci ele geçirmeyen mod yalnız macOS 15+; Windows'ta görünür ekranı sürüyor. |
| Canlı ekran akışı isteği | [anthropics/claude-code#117751](https://github.com/anthropics/claude-code/issues/117751) (16.12.2026): açık, backlog, Anthropic yanıtı yok. Yorum: bugün adım başı 2–5 sn, istenen ~1–2 fps. |

## 4. Sonuç

Fark "screenshot vs video" değil, **algı döngüsünün gecikmesi**. Astra bile masaüstü
ajanında canlı video izlemiyor; Skydive'ın hızı AX ağacı + diff'ten geliyor. Claude'un
video/ses girdisi olmadığı için modeli değiştiremeyiz — ama algıyı **olay güdümlü**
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
