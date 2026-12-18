# PDF fonts

`NotoNaskhArabic-Regular.ttf` is bundled for contract/invoice PDFs so Arabic
glyphs render the same on Linux production and local Windows.

- Source: [Noto Fonts](https://github.com/googlefonts/noto-fonts) (Noto Naskh Arabic)
- License: SIL Open Font License 1.1

Do not remove this file from deploys; `pdf-fonts.ts` loads it first.

Also keep `../car-map.png` in deploys — contract PDFs load it for the vehicle
condition diagram (`contract-pdf.tsx`).
