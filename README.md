# Tecton Studios Discord Botu

Roblox oyun geliştirme grubu **Tecton Studios** için hazırlanmış Discord botu.
Botun yazdığı tüm mesajlar önce Türkçe, ardından ikinci paragrafta İngilizce yazılır.

## Neler yapar?
- `/setup` ile roller, kategoriler, kanallar ve kanal izinlerini otomatik kurar
- Kuralları ve ticket panelini kendisi yazar
- Gelen-giden kanalı (`join-leave`): hoş geldin / görüşürüz mesajları, yeni üyeye otomatik Member rolü
- Ticket sistemi (menüden konu seçme, kapatınca konuşma dökümü log kanalına gider)
- Moderasyon: ban, unban, kick, timeout, warn, purge, lock, slowmode + AutoMod
- Her 1 saatte `game-updates` kanalına oyun güncellemesi paylaşır

## Kurulum
1. Node.js 18 veya üstünü kur (https://nodejs.org → LTS)
2. Klasörde terminal aç: `npm install`
3. `.env` dosyası oluştur:
```
DISCORD_TOKEN=buraya_bot_tokeni
```
4. `npm start`
5. Discord'da `/setup` yaz.

## Saatlik güncellemeler nasıl çalışır?
Bot her saat başı `game-updates` kanalına şunları paylaşır (hangisi doluysa):
- `/progress` ile girdiğin geliştirme yüzdesi ve ne üzerinde çalıştığın
- `/devnote add` ile eklediğin notlar (her saat sıradaki not paylaşılır)
- `/game-set` ile bağladığın Roblox oyununun canlı istatistikleri (oyuncu, ziyaret, favori, beğeni)

Paylaşım aralığını değiştirmek için `.env` dosyasına `UPDATE_INTERVAL_MINUTES=30` gibi bir satır ekleyebilirsin.
