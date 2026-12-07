require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const {
  Client, GatewayIntentBits, PermissionFlagsBits: P, ChannelType, SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, Events, MessageFlags,
  AttachmentBuilder, ActivityType, AutoModerationRuleEventType, AutoModerationRuleTriggerType,
  AutoModerationActionType,
} = require('discord.js');

/* Render gibi barındırmalarda botun "canlı" kalması için küçük web sunucusu
   Small web server so hosts like Render can keep the bot alive (ping it with cron-job.org) */
http.createServer((_, res) => { res.writeHead(200); res.end('Tecton Studios bot is running'); })
  .listen(process.env.PORT || 3000);

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

/* ───────────────────────── Dil yardımcıları (önce Türkçe, sonra İngilizce) ───────────────────────── */
const E = MessageFlags.Ephemeral;
const C = { ok: 0x2ecc71, err: 0xe74c3c, info: 0x3498db, warn: 0xf1c40f };
const bi = (tr, en) => `${tr}\n\n${en}`;
const emb = (title, tr, en, color = C.info) =>
  new EmbedBuilder().setTitle(title).setDescription(bi(tr, en)).setColor(color).setTimestamp().setFooter({ text: 'Tecton Studios' });
const fail = (i, tr, en) => {
  const p = { content: `❌ ${tr}\n\n❌ ${en}` };
  return (i.deferred || i.replied) ? i.editReply(p) : i.reply({ ...p, flags: E });
};
const ok = (i, tr, en) => i.reply({ content: `✅ ${tr}\n\n✅ ${en}`, flags: E });
const NOPERM = ['Bu komutu kullanma yetkin yok.', 'You do not have permission to use this command.'];
const NOSETUP = ['Önce /setup komutu çalıştırılmalı.', 'Please run /setup first.'];

/* ───────────────────────── Veri (data.json + Discord'a yedek) ─────────────────────────
   Render gibi yerlerde dosyalar silinebildiği için veri, sunucudaki gizli "bot-data" kanalına da yedeklenir.
   On hosts that wipe files, data is also backed up to a hidden "bot-data" channel. */
const DB_FILE = path.join(__dirname, 'data.json');
let db = {};
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { /* ilk çalıştırma */ }
const cfgOf = (id) => {
  db[id] ??= {};
  const g = db[id];
  g.roles ??= {}; g.channels ??= {}; g.warns ??= {}; g.game ??= {}; g.notes ??= [];
  g.noteIdx ??= 0; g.lastPost ??= 0; g.progress ??= null;
  return g;
};

let localTimer = null;
let remoteTimer = null;
const lastPushed = new Map();
const dataChannel = (guild) => guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name.endsWith('bot-data'));

function save() {
  if (!localTimer) {
    localTimer = setTimeout(() => {
      localTimer = null;
      try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); } catch { /* yoksay */ }
    }, 1500);
  }
  if (!remoteTimer) remoteTimer = setTimeout(() => { remoteTimer = null; syncRemote().catch(() => {}); }, 20000);
}

async function syncRemote() {
  for (const guild of client.guilds.cache.values()) {
    const ch = dataChannel(guild);
    const g = db[guild.id];
    if (!ch || !g) continue;
    const json = JSON.stringify(g);
    if (lastPushed.get(guild.id) === json) continue;
    try {
      const msg = await ch.send({
        content: 'Bot verisi — silmeyin / Bot data — do not delete',
        files: [new AttachmentBuilder(Buffer.from(json, 'utf8'), { name: 'data.json' })],
      });
      lastPushed.set(guild.id, json);
      const old = await ch.messages.fetch({ limit: 20 });
      for (const m of old.values()) {
        if (m.id !== msg.id && m.author.id === client.user.id && m.attachments.size) await m.delete().catch(() => {});
      }
    } catch (e) { console.error('Remote save failed:', e.message); }
  }
}

async function loadRemote(guild) {
  const ch = dataChannel(guild);
  if (!ch) return;
  const msgs = await ch.messages.fetch({ limit: 20 }).catch(() => null);
  const m = msgs?.find((x) => x.author.id === client.user.id && x.attachments.first()?.name === 'data.json');
  if (!m) return;
  try {
    const res = await fetch(m.attachments.first().url);
    db[guild.id] = await res.json();
    lastPushed.set(guild.id, JSON.stringify(db[guild.id]));
    console.log(`💾 Veri Discord'dan yüklendi / Data restored from Discord: ${guild.name}`);
  } catch (e) { console.error('Remote load failed:', e.message); }
}

async function flushAndExit() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    await Promise.race([syncRemote(), new Promise((r) => setTimeout(r, 8000))]);
  } catch { /* yoksay */ }
  process.exit(0);
}
process.on('SIGTERM', flushAndExit);
process.on('SIGINT', flushAndExit);

/* ───────────────────────── Roller / Roles ───────────────────────── */
const ROLES = [
  { key: 'founder', name: '👑 Founder', color: 0xe74c3c, hoist: true, perms: [P.Administrator] },
  { key: 'admin', name: '⚡ Admin', color: 0xe67e22, hoist: true,
    perms: [P.ViewAuditLog, P.KickMembers, P.BanMembers, P.ManageMessages, P.ManageChannels, P.ManageNicknames, P.ModerateMembers, P.MoveMembers, P.MuteMembers] },
  { key: 'mod', name: '🔨 Moderator', color: 0xf1c40f, hoist: true,
    perms: [P.KickMembers, P.ModerateMembers, P.ManageMessages, P.ManageNicknames, P.MoveMembers, P.MuteMembers] },
  { key: 'dev', name: '💻 Developer', color: 0x3498db, hoist: true, perms: [] },
  { key: 'scripter', name: '📜 Scripter', color: 0x1abc9c, hoist: true, perms: [] },
  { key: 'builder', name: '🧱 Builder', color: 0xe91e63, hoist: true, perms: [] },
  { key: 'artist', name: '🎨 Artist', color: 0x9b59b6, hoist: true, perms: [] },
  { key: 'tester', name: '🧪 Tester', color: 0x2ecc71, hoist: true, perms: [] },
  { key: 'member', name: '🎮 Member', color: 0x95a5a6, hoist: false, perms: [] },
];
const STAFF = ['founder', 'admin', 'mod'];
const TEAM = ['dev', 'scripter', 'builder', 'artist', 'tester'];

const hasRole = (m, keys) => keys.some((k) => { const id = cfgOf(m.guild.id).roles[k]; return id && m.roles.cache.has(id); });
const isStaff = (m) => m.permissions.has(P.Administrator) || hasRole(m, STAFF);
const isTeam = (m) => isStaff(m) || hasRole(m, TEAM);

/* ───────────────────────── Kanal yerleşimi / Channel layout ───────────────────────── */
const LAYOUT = [
  { name: '📌 INFORMATION', access: 'public', channels: [
    { type: 'text', name: '📢・announcements', key: 'announcements', readonly: true },
    { type: 'text', name: '📜・rules', key: 'rules', readonly: true, post: 'rules' },
    { type: 'text', name: '👋・join-leave', key: 'joinLeave', readonly: true },
  ] },
  { name: '💬 GENERAL', access: 'public', channels: [
    { type: 'text', name: '💬・general' },
    { type: 'text', name: '📸・media' },
    { type: 'text', name: '🎲・off-topic' },
    { type: 'text', name: '🤖・bot-commands' },
  ] },
  { name: '🎮 ROBLOX', access: 'public', channels: [
    { type: 'text', name: '🎮・roblox-chat' },
    { type: 'text', name: '💡・game-ideas' },
    { type: 'text', name: '🐞・bug-reports' },
    { type: 'text', name: '📷・showcase' },
  ] },
  { name: '📰 UPDATES', access: 'public', channels: [
    { type: 'text', name: '📡・game-updates', key: 'gameUpdates', readonly: true },
    { type: 'text', name: '📝・changelog', readonly: true, writers: [...STAFF, ...TEAM] },
  ] },
  { name: '🔊 VOICE', access: 'public', channels: [
    { type: 'voice', name: '🔊 General Voice' },
    { type: 'voice', name: '💤 AFK' },
  ] },
  { name: '🎫 SUPPORT', access: 'public', channels: [
    { type: 'text', name: '🎫・create-ticket', key: 'ticketPanel', readonly: true, post: 'ticket' },
  ] },
  { name: '📂 TICKETS', access: 'staff', key: 'ticketCategory', channels: [] },
  { name: '🔧 DEV TEAM', access: 'team', channels: [
    { type: 'text', name: '💻・dev-chat' },
    { type: 'text', name: '📜・scripting' },
    { type: 'text', name: '🧱・building' },
    { type: 'text', name: '🎨・ui-art' },
    { type: 'text', name: '✅・tasks' },
    { type: 'voice', name: '🎧 Dev Meeting' },
  ] },
  { name: '🔒 STAFF', access: 'staff', channels: [
    { type: 'text', name: '🔒・staff-chat' },
  ] },
  { name: '📊 LOGS', access: 'staff', channels: [
    { type: 'text', name: '🔨・mod-log', key: 'modLog' },
    { type: 'text', name: '🎫・ticket-log', key: 'ticketLog' },
    { type: 'text', name: '💾・bot-data', key: 'dataLog', hideFrom: ['admin', 'mod'] },
  ] },
];

const ALLOW = [P.ViewChannel, P.ReadMessageHistory, P.SendMessages, P.Connect, P.Speak, P.AttachFiles, P.EmbedLinks, P.AddReactions];
function categoryOverwrites(guild, R, access) {
  if (access === 'public') return [];
  const allowed = access === 'team' ? [...STAFF, ...TEAM] : STAFF;
  return [
    { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
    ...allowed.map((k) => ({ id: R[k], allow: ALLOW })),
  ];
}

// Sunucudaki mevcut rol/kanalları isimlerinden bulup ID'leri geri yükler
function discover(guild) {
  const cfg = cfgOf(guild.id);
  for (const r of ROLES) {
    const role = guild.roles.cache.find((x) => x.name === r.name);
    if (role) cfg.roles[r.key] = role.id;
  }
  for (const cat of LAYOUT) {
    const category = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === cat.name);
    if (!category) continue;
    if (cat.key) cfg.channels[cat.key] = category.id;
    for (const def of cat.channels) {
      if (!def.key) continue;
      const type = def.type === 'voice' ? ChannelType.GuildVoice : ChannelType.GuildText;
      const wanted = type === ChannelType.GuildText ? def.name.toLowerCase() : def.name;
      const ch = guild.channels.cache.find((c) => c.parentId === category.id && c.type === type && c.name === wanted);
      if (ch) cfg.channels[def.key] = ch.id;
    }
  }
}

/* ───────────────────────── Kural ve panel mesajları ───────────────────────── */
const rulesEmbed = () => emb('📜 Kurallar | Rules',
  [
    '**1. Saygılı ol.** Hakaret, taciz ve nefret söylemi yasaktır.',
    '**2. Uygunsuz içerik yok.** NSFW, aşırı şiddet veya rahatsız edici paylaşımlar yasaktır.',
    '**3. Spam ve reklam yok.** İzinsiz sunucu daveti, link veya kendini tanıtma yasaktır.',
    '**4. Roblox kurallarına uy.** Hile, exploit ve hesap ticareti paylaşımları yasaktır.',
    '**5. Doğru kanalı kullan.** Hataları bug-reports, fikirleri game-ideas kanalına yaz.',
    '**6. Kişisel bilgi paylaşma.** Kendi veya başkasının özel bilgilerini paylaşma.',
    '**7. Yetkililere saygı göster.** Bir sorunun olursa ticket aç.',
    '',
    '⚠️ Kurallara uymayanlara uyarı, susturma, atma veya yasaklama uygulanır.',
  ].join('\n'),
  [
    '**1. Be respectful.** Insults, harassment and hate speech are not allowed.',
    '**2. No inappropriate content.** NSFW, extreme violence or disturbing posts are not allowed.',
    '**3. No spam or advertising.** Unapproved invites, links or self-promotion are not allowed.',
    '**4. Follow the Roblox rules.** No cheats, exploits or account trading.',
    '**5. Use the right channel.** Post bugs in bug-reports and ideas in game-ideas.',
    '**6. Do not share personal information.** Neither yours nor anyone else\'s.',
    '**7. Respect the staff.** If you have a problem, open a ticket.',
    '',
    '⚠️ Rule breakers may receive a warning, timeout, kick or ban.',
  ].join('\n'), C.warn);

const ticketRow = () => new ActionRowBuilder().addComponents(
  new StringSelectMenuBuilder().setCustomId('ticket_type').setPlaceholder('Bir konu seç / Select a topic').addOptions(
    { label: 'Destek / Support', value: 'support', emoji: '🛠', description: 'Ekipten yardım al / Get help from the team' },
    { label: 'Bildirim / Report', value: 'report', emoji: '🚨', description: 'Hata veya oyuncu bildir / Report a bug or a player' },
    { label: 'İş Birliği / Business', value: 'business', emoji: '🤝', description: 'Ortaklık ve iş birliği / Partnership and business' },
  ));
const ticketPanel = () => ({
  embeds: [emb('🎫 Destek | Support',
    'Yardıma mı ihtiyacın var? Aşağıdaki menüden konunu seç, ekibimiz için özel bir kanal açılsın.',
    'Need help? Pick a topic from the menu below and a private channel will be opened for our team.')],
  components: [ticketRow()],
});

async function postIfEmpty(ch, payload) {
  const msgs = await ch.messages.fetch({ limit: 1 }).catch(() => null);
  if (msgs && !msgs.size) await ch.send(payload);
}

/* ───────────────────────── Kurulum / Setup ───────────────────────── */
async function setupRoles(guild) {
  await guild.roles.fetch();
  const cfg = cfgOf(guild.id);
  for (const r of ROLES) {
    let role = guild.roles.cache.get(cfg.roles[r.key]) || guild.roles.cache.find((x) => x.name === r.name);
    if (!role) {
      role = await guild.roles.create({
        name: r.name, color: r.color, hoist: r.hoist, permissions: r.perms, reason: 'Tecton Studios setup',
      });
    }
    cfg.roles[r.key] = role.id;
  }
  save();
}

async function setupChannels(guild) {
  const cfg = cfgOf(guild.id);
  const R = cfg.roles;
  await guild.channels.fetch();
  let created = 0;
  for (const cat of LAYOUT) {
    let category = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === cat.name);
    if (!category) {
      category = await guild.channels.create({
        name: cat.name, type: ChannelType.GuildCategory, permissionOverwrites: categoryOverwrites(guild, R, cat.access),
      });
      created++;
    }
    if (cat.key) cfg.channels[cat.key] = category.id;

    for (const def of cat.channels) {
      const type = def.type === 'voice' ? ChannelType.GuildVoice : ChannelType.GuildText;
      const wanted = type === ChannelType.GuildText ? def.name.toLowerCase() : def.name;
      let ch = guild.channels.cache.find((c) => c.parentId === category.id && c.type === type && c.name === wanted);
      if (!ch) {
        ch = await guild.channels.create({ name: def.name, type, parent: category.id });
        created++;
        if (def.readonly) {
          await ch.permissionOverwrites.edit(guild.roles.everyone.id, { SendMessages: false });
          for (const k of def.writers ?? STAFF) await ch.permissionOverwrites.edit(R[k], { SendMessages: true });
        }
        for (const k of def.hideFrom ?? []) await ch.permissionOverwrites.edit(R[k], { ViewChannel: false });
      }
      if (def.key) cfg.channels[def.key] = ch.id;
      if (def.post === 'rules') await postIfEmpty(ch, { embeds: [rulesEmbed()] });
      if (def.post === 'ticket') await postIfEmpty(ch, ticketPanel());
    }
  }
  save();
  return created;
}

/* ───────────────────────── Yardımcılar ───────────────────────── */
async function log(guild, key, embed) {
  const id = cfgOf(guild.id).channels[key];
  const ch = id && guild.channels.cache.get(id);
  if (ch) await ch.send({ embeds: [embed] }).catch(() => {});
}
async function done(i, title, tr, en, color = C.ok) {
  const e = emb(title, tr, en, color);
  await i.reply({ embeds: [e] });
  await log(i.guild, 'modLog', e);
}
function hierarchyError(i, target) {
  if (target.id === i.user.id) return ['Kendi üzerinde işlem yapamazsın.', 'You cannot do this to yourself.'];
  if (target.id === i.guild.ownerId) return ['Sunucu sahibi üzerinde işlem yapılamaz.', 'You cannot do this to the server owner.'];
  if (i.user.id !== i.guild.ownerId && i.member.roles.highest.position <= target.roles.highest.position)
    return ['Bu kişinin rolü seninkine eşit veya daha yüksek.', 'This user\'s role is equal to or higher than yours.'];
  return null;
}
async function setLock(guild, ch, lock) {
  const R = cfgOf(guild.id).roles;
  await ch.permissionOverwrites.edit(guild.roles.everyone.id, { SendMessages: lock ? false : null });
  for (const k of STAFF) if (R[k]) await ch.permissionOverwrites.edit(R[k], { SendMessages: lock ? true : null });
}
const getJson = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};

/* ───────────────────────── Ticket ───────────────────────── */
async function openTicket(i) {
  const cfg = cfgOf(i.guild.id);
  i.message.edit({ components: [ticketRow()] }).catch(() => {}); // menüyü sıfırlar / resets the menu
  if (!cfg.channels.ticketCategory) return fail(i, ...NOSETUP);
  const existing = i.guild.channels.cache.find((c) => c.parentId === cfg.channels.ticketCategory && c.topic?.startsWith(`ticket:${i.user.id}:`));
  if (existing) return fail(i, `Zaten açık bir ticketın var: ${existing}`, `You already have an open ticket: ${existing}`);
  await i.deferReply({ flags: E });

  const type = i.values[0];
  const base = i.user.username.replace(/[^a-z0-9]/gi, '').toLowerCase() || i.user.id.slice(-4);
  const staffIds = STAFF.map((k) => cfg.roles[k]).filter(Boolean);
  const perms = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
  const ch = await i.guild.channels.create({
    name: `${type}-${base}`.slice(0, 90), type: ChannelType.GuildText, parent: cfg.channels.ticketCategory,
    topic: `ticket:${i.user.id}:${type}`,
    permissionOverwrites: [
      { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
      { id: i.user.id, allow: perms },
      ...staffIds.map((id) => ({ id, allow: perms })),
    ],
  });
  await ch.send({
    content: `${i.user} ${staffIds.slice(1).map((id) => `<@&${id}>`).join(' ')}`,
    embeds: [emb('🎫 Destek Talebi | Support Ticket',
      `Merhaba! Konu: **${type}**. Lütfen sorununu ayrıntılı şekilde yaz, ekibimiz en kısa sürede dönüş yapacak. Kapatmak için aşağıdaki butonu kullan.`,
      `Hello! Topic: **${type}**. Please describe your issue in detail and our team will get back to you shortly. Use the button below to close the ticket.`)],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket_close').setLabel('Kapat / Close').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    )],
  });
  await i.editReply({ content: `✅ Ticketın açıldı: ${ch}\n\n✅ Your ticket has been opened: ${ch}` });
  await log(i.guild, 'ticketLog', emb('🎫 Ticket Açıldı | Ticket Opened', `${i.user} → ${ch} (${type})`, `${i.user} → ${ch} (${type})`, C.ok));
}

async function closeTicket(i) {
  const ch = i.channel;
  if (!ch.topic?.startsWith('ticket:')) return fail(i, 'Bu bir ticket kanalı değil.', 'This is not a ticket channel.');
  const ownerId = ch.topic.split(':')[1];
  if (i.user.id !== ownerId && !isStaff(i.member)) return fail(i, ...NOPERM);
  await i.reply('🔒 Ticket 5 saniye içinde kapatılıyor.\n\n🔒 This ticket will be closed in 5 seconds.');

  const msgs = [...(await ch.messages.fetch({ limit: 100 })).values()].reverse();
  const text = msgs.map((m) => `[${m.createdAt.toISOString()}] ${m.author.username}: ${m.content}${m.attachments.size ? ' ' + m.attachments.map((a) => a.url).join(' ') : ''}`).join('\n') || 'No messages.';
  const logId = cfgOf(i.guild.id).channels.ticketLog;
  const logCh = logId && i.guild.channels.cache.get(logId);
  if (logCh) {
    await logCh.send({
      embeds: [emb('🔒 Ticket Kapatıldı | Ticket Closed', `**Kanal:** ${ch.name}\n**Sahibi:** <@${ownerId}>\n**Kapatan:** ${i.user}`, `**Channel:** ${ch.name}\n**Owner:** <@${ownerId}>\n**Closed by:** ${i.user}`, C.err)],
      files: [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: `${ch.name}.txt` })],
    }).catch(() => {});
  }
  setTimeout(() => ch.delete().catch(() => {}), 5000);
}

/* ───────────────────────── Saatlik oyun güncellemesi / Hourly game update ───────────────────────── */
const POST_INTERVAL = (Number(process.env.UPDATE_INTERVAL_MINUTES) || 60) * 60000;

async function fetchGameInfo(universeId) {
  if (!universeId) return null;
  const [g, v, ic] = await Promise.allSettled([
    getJson(`https://games.roblox.com/v1/games?universeIds=${universeId}`),
    getJson(`https://games.roblox.com/v1/games/votes?universeIds=${universeId}`),
    getJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${universeId}&size=256x256&format=Png&isCircular=false`),
  ]);
  const info = g.status === 'fulfilled' ? g.value.data?.[0] : null;
  if (!info) return null;
  return {
    info,
    votes: v.status === 'fulfilled' ? v.value.data?.[0] : null,
    icon: ic.status === 'fulfilled' ? ic.value.data?.[0]?.imageUrl : null,
  };
}

async function buildUpdate(guild) {
  const g = cfgOf(guild.id);
  const gi = await fetchGameInfo(g.game.universeId);
  const note = g.notes.length ? g.notes[g.noteIdx % g.notes.length] : null;
  if (!gi && !g.progress && !note) return null;

  const name = g.game.name || gi?.info.name || 'Tecton Studios';
  const tr = [`**${name}** için saatlik güncelleme!`];
  const en = [`Hourly update for **${name}**!`];
  if (g.progress) {
    const p = g.progress.percent;
    const bar = '▰'.repeat(Math.round(p / 10)) + '▱'.repeat(10 - Math.round(p / 10));
    tr.push(`🛠 Geliştirme: ${bar} %${p}\nŞu an: ${g.progress.tr}`);
    en.push(`🛠 Development: ${bar} ${p}%\nCurrently: ${g.progress.en}`);
  }
  if (note) { tr.push(`📝 ${note.tr}`); en.push(`📝 ${note.en}`); g.noteIdx++; }

  const e = new EmbedBuilder().setTitle('📡 Oyun Güncellemesi | Game Update')
    .setDescription(`${tr.join('\n\n')}\n\n${en.join('\n\n')}`)
    .setColor(C.info).setTimestamp().setFooter({ text: 'Tecton Studios' });
  const components = [];
  if (gi) {
    const n = (x) => Number(x ?? 0).toLocaleString('en-US');
    const up = gi.votes?.upVotes ?? 0; const down = gi.votes?.downVotes ?? 0;
    e.addFields(
      { name: '👥 Oynayan | Playing', value: n(gi.info.playing), inline: true },
      { name: '👁 Ziyaret | Visits', value: n(gi.info.visits), inline: true },
      { name: '⭐ Favori | Favorites', value: n(gi.info.favoritedCount), inline: true },
      { name: '👍 Beğeni | Likes', value: up + down ? `${Math.round((up / (up + down)) * 100)}%` : '—', inline: true },
    );
    if (gi.icon) e.setThumbnail(gi.icon);
    if (gi.info.rootPlaceId) {
      const url = `https://www.roblox.com/games/${gi.info.rootPlaceId}`;
      components.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel('Oyna / Play').setStyle(ButtonStyle.Link).setURL(url),
      ));
    }
  }
  return { embeds: [e], components };
}

async function postUpdate(guild) {
  const g = cfgOf(guild.id);
  g.lastPost = Date.now();
  const ch = guild.channels.cache.get(g.channels.gameUpdates);
  if (!ch) return false;
  const payload = await buildUpdate(guild);
  save();
  if (!payload) return false;
  await ch.send(payload);
  return true;
}

async function tick() {
  for (const guild of client.guilds.cache.values()) {
    const g = cfgOf(guild.id);
    if (!g.channels.gameUpdates || Date.now() - g.lastPost < POST_INTERVAL) continue;
    await postUpdate(guild).catch((e) => console.error('Update post failed:', e.message));
  }
}

/* ───────────────────────── Komut tanımları / Command definitions ───────────────────────── */
const S = (n, d) => new SlashCommandBuilder().setName(n).setDescription(d);
const commands = [
  S('help', 'Show all commands'),
  S('setup', 'Create roles, channels, permissions, rules and the ticket panel').setDefaultMemberPermissions(P.Administrator),
  S('automod', 'Enable invite-link, spam and mass-mention protection').setDefaultMemberPermissions(P.Administrator),

  // Oyun güncellemeleri
  S('game-set', 'Set the Roblox game used in hourly updates (staff)')
    .addStringOption((o) => o.setName('name').setDescription('Game name'))
    .addStringOption((o) => o.setName('universe_id').setDescription('Roblox Universe ID'))
    .addStringOption((o) => o.setName('place_id').setDescription('Roblox Place ID (Universe ID is found automatically)')),
  S('progress', 'Set the development progress shown in hourly updates (team)')
    .addIntegerOption((o) => o.setName('percent').setDescription('0-100').setRequired(true).setMinValue(0).setMaxValue(100))
    .addStringOption((o) => o.setName('focus_tr').setDescription('What are you working on? (Turkish)').setRequired(true).setMaxLength(200))
    .addStringOption((o) => o.setName('focus_en').setDescription('What are you working on? (English)').setRequired(true).setMaxLength(200)),
  S('devnote', 'Manage rotating dev notes used in hourly updates (team)')
    .addSubcommand((s) => s.setName('add').setDescription('Add a note')
      .addStringOption((o) => o.setName('text_tr').setDescription('Note (Turkish)').setRequired(true).setMaxLength(300))
      .addStringOption((o) => o.setName('text_en').setDescription('Note (English)').setRequired(true).setMaxLength(300)))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove a note')
      .addIntegerOption((o) => o.setName('number').setDescription('Note number').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('list').setDescription('List notes')),
  S('post-update', 'Post a game update right now (team)'),
  S('announce', 'Send a bilingual announcement (staff)')
    .addStringOption((o) => o.setName('text_tr').setDescription('Text (Turkish). Use \\n for a new line').setRequired(true).setMaxLength(1500))
    .addStringOption((o) => o.setName('text_en').setDescription('Text (English). Use \\n for a new line').setRequired(true).setMaxLength(1500))
    .addStringOption((o) => o.setName('title').setDescription('Title').setMaxLength(100))
    .addStringOption((o) => o.setName('ping').setDescription('Who to ping?')
      .addChoices({ name: 'Nobody', value: 'none' }, { name: '@everyone', value: 'everyone' }, { name: '@here', value: 'here' })),

  // Ticket
  S('ticket-panel', 'Send the ticket panel to this channel').setDefaultMemberPermissions(P.Administrator),
  S('ticket-add', 'Add a user to this ticket')
    .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true)),

  // Moderasyon
  S('ban', 'Ban a user').setDefaultMemberPermissions(P.BanMembers)
    .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason')),
  S('unban', 'Unban a user').setDefaultMemberPermissions(P.BanMembers)
    .addStringOption((o) => o.setName('user_id').setDescription('User ID').setRequired(true)),
  S('kick', 'Kick a user').setDefaultMemberPermissions(P.KickMembers)
    .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason')),
  S('timeout', 'Timeout (mute) a user').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true))
    .addIntegerOption((o) => o.setName('minutes').setDescription('Minutes').setRequired(true).setMinValue(1).setMaxValue(40320))
    .addStringOption((o) => o.setName('reason').setDescription('Reason')),
  S('untimeout', 'Remove a timeout').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true)),
  S('warn', 'Warn a user (3 warnings = 1 hour timeout)').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason').setRequired(true)),
  S('warnings', 'Show a user\'s warnings').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true)),
  S('clear-warnings', 'Clear all warnings of a user').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption((o) => o.setName('user').setDescription('User').setRequired(true)),
  S('purge', 'Delete messages').setDefaultMemberPermissions(P.ManageMessages)
    .addIntegerOption((o) => o.setName('amount').setDescription('1-100').setRequired(true).setMinValue(1).setMaxValue(100))
    .addUserOption((o) => o.setName('user').setDescription('Only delete this user\'s messages')),
  S('lock', 'Lock a channel').setDefaultMemberPermissions(P.ManageChannels)
    .addChannelOption((o) => o.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText)),
  S('unlock', 'Unlock a channel').setDefaultMemberPermissions(P.ManageChannels)
    .addChannelOption((o) => o.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText)),
  S('slowmode', 'Set slowmode for this channel').setDefaultMemberPermissions(P.ManageChannels)
    .addIntegerOption((o) => o.setName('seconds').setDescription('0 = off').setRequired(true).setMinValue(0).setMaxValue(21600)),
].map((c) => c.toJSON());

/* ───────────────────────── Komut işleyicileri / Handlers ───────────────────────── */
const handlers = {
  async help(i) {
    const lines = commands.map((c) => `${c.default_member_permissions != null ? '🔒 ' : ''}\`/${c.name}\` — ${c.description}`);
    const e = emb('📖 Yardım | Help',
      'Tüm komutlar aşağıda listelenmiştir. 🔒 işaretli komutlar yetki gerektirir.',
      'All commands are listed below. Commands marked with 🔒 require permissions.');
    e.setDescription(`${bi('Tüm komutlar aşağıda listelenmiştir. 🔒 işaretli komutlar yetki gerektirir.', 'All commands are listed below. Commands marked with 🔒 require permissions.')}\n\n${lines.join('\n')}`.slice(0, 4000));
    await i.reply({ embeds: [e], flags: E });
  },

  async setup(i) {
    if (!i.guild.members.me.permissions.has(P.Administrator))
      return fail(i, 'Botun "Administrator" yetkisi olmalı.', 'The bot needs the "Administrator" permission.');
    await i.deferReply({ flags: E });
    await setupRoles(i.guild);
    const created = await setupChannels(i.guild);
    await i.editReply({ embeds: [emb('✅ Kurulum Tamamlandı | Setup Complete',
      `Roller hazır ve **${created}** yeni kategori/kanal oluşturuldu. Kuralları ve ticket panelini bot yazdı. Şimdi kendine **Founder** rolünü ver ve oyun bilgisi için \`/game-set\` ile \`/progress\` komutlarını kullan.`,
      `Roles are ready and **${created}** new categories/channels were created. The bot posted the rules and the ticket panel. Now give yourself the **Founder** role and use \`/game-set\` and \`/progress\` for the game info.`, C.ok)] });
  },

  async automod(i) {
    await i.deferReply({ flags: E });
    const g = i.guild;
    const cfg = cfgOf(g.id);
    const exempt = STAFF.map((k) => cfg.roles[k]).filter(Boolean);
    const actions = (msg) => {
      const a = [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage: msg } }];
      if (cfg.channels.modLog && g.channels.cache.has(cfg.channels.modLog))
        a.push({ type: AutoModerationActionType.SendAlertMessage, metadata: { channel: cfg.channels.modLog } });
      return a;
    };
    const defs = [
      { name: 'Tecton - Invite Links', triggerType: AutoModerationRuleTriggerType.Keyword,
        triggerMetadata: { regexPatterns: ['(discord\\.gg|discord(app)?\\.com/invite)/\\S+'] }, msg: 'Davet linki yasak / Invite links are not allowed' },
      { name: 'Tecton - Spam', triggerType: AutoModerationRuleTriggerType.Spam, msg: 'Spam yasak / Spam is not allowed' },
      { name: 'Tecton - Mass Mentions', triggerType: AutoModerationRuleTriggerType.MentionSpam,
        triggerMetadata: { mentionTotalLimit: 5 }, msg: 'Çok fazla etiket / Too many mentions' },
    ];
    const existing = await g.autoModerationRules.fetch();
    const made = []; const failed = [];
    for (const d of defs) {
      if (existing.some((r) => r.name === d.name)) continue;
      try {
        await g.autoModerationRules.create({
          name: d.name, eventType: AutoModerationRuleEventType.MessageSend, triggerType: d.triggerType,
          triggerMetadata: d.triggerMetadata, actions: actions(d.msg), exemptRoles: exempt, enabled: true,
        });
        made.push(d.name);
      } catch (e) { failed.push(`${d.name}: ${e.message}`); }
    }
    const list = made.length ? made.join(', ') : '—';
    await i.editReply(`✅ AutoMod hazır. Yeni kurulan kurallar: ${list}${failed.length ? `\n❌ Hata: ${failed.join(' | ')}` : ''}\n\n✅ AutoMod is ready. Newly created rules: ${list}${failed.length ? `\n❌ Error: ${failed.join(' | ')}` : ''}`);
  },

  /* Oyun güncellemeleri / Game updates */
  async 'game-set'(i) {
    if (!isStaff(i.member)) return fail(i, ...NOPERM);
    await i.deferReply({ flags: E });
    const g = cfgOf(i.guild.id);
    const name = i.options.getString('name');
    let universeId = i.options.getString('universe_id');
    const placeId = i.options.getString('place_id');
    if (!universeId && placeId) {
      try { universeId = String((await getJson(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`)).universeId); }
      catch { return fail(i, 'Place ID ile Universe ID bulunamadı.', 'Could not find a Universe ID for that Place ID.'); }
    }
    if (name) g.game.name = name;
    if (universeId) g.game.universeId = universeId.trim();
    save();
    const gi = await fetchGameInfo(g.game.universeId);
    await i.editReply(gi
      ? `✅ Oyun kaydedildi: **${gi.info.name}** (şu an ${gi.info.playing ?? 0} oyuncu). Saatlik güncellemelerde canlı istatistikler görünecek.\n\n✅ Game saved: **${gi.info.name}** (${gi.info.playing ?? 0} playing now). Live stats will appear in the hourly updates.`
      : `✅ Bilgiler kaydedildi. Oyun henüz herkese açık değilse istatistikler yayınlandıktan sonra görünür; o zamana kadar \`/progress\` ve \`/devnote\` kullan.\n\n✅ Saved. If the game is not public yet, stats will appear after it is published; until then use \`/progress\` and \`/devnote\`.`);
  },

  async progress(i) {
    if (!isTeam(i.member)) return fail(i, ...NOPERM);
    const percent = i.options.getInteger('percent');
    cfgOf(i.guild.id).progress = { percent, tr: i.options.getString('focus_tr'), en: i.options.getString('focus_en') };
    save();
    await ok(i, `İlerleme %${percent} olarak kaydedildi. Sonraki saatlik güncellemede görünecek.`, `Progress saved as ${percent}%. It will appear in the next hourly update.`);
  },

  async devnote(i) {
    if (!isTeam(i.member)) return fail(i, ...NOPERM);
    const g = cfgOf(i.guild.id);
    const sub = i.options.getSubcommand();
    if (sub === 'add') {
      g.notes.push({ tr: i.options.getString('text_tr'), en: i.options.getString('text_en') });
      save();
      return ok(i, `Not eklendi (toplam ${g.notes.length}).`, `Note added (total ${g.notes.length}).`);
    }
    if (sub === 'remove') {
      const n = i.options.getInteger('number');
      if (n > g.notes.length) return fail(i, 'Böyle bir not yok.', 'There is no such note.');
      g.notes.splice(n - 1, 1); save();
      return ok(i, 'Not silindi.', 'Note removed.');
    }
    const text = g.notes.length ? g.notes.map((x, k) => `**${k + 1}.** ${x.tr}\n↳ ${x.en}`).join('\n') : '—';
    await i.reply({ content: text.slice(0, 1900), flags: E });
  },

  async 'post-update'(i) {
    if (!isTeam(i.member)) return fail(i, ...NOPERM);
    await i.deferReply({ flags: E });
    const posted = await postUpdate(i.guild);
    await i.editReply(posted
      ? '✅ Güncelleme paylaşıldı.\n\n✅ Update posted.'
      : '❌ Paylaşılacak içerik yok. Önce /progress, /devnote veya /game-set kullan.\n\n❌ Nothing to post. Use /progress, /devnote or /game-set first.');
  },

  async announce(i) {
    if (!isStaff(i.member)) return fail(i, ...NOPERM);
    const cfg = cfgOf(i.guild.id);
    const ch = i.guild.channels.cache.get(cfg.channels.announcements);
    if (!ch) return fail(i, ...NOSETUP);
    const fix = (s) => s.replace(/\\n/g, '\n');
    const ping = i.options.getString('ping');
    const e = emb(i.options.getString('title') ?? '📢 Duyuru | Announcement', fix(i.options.getString('text_tr')), fix(i.options.getString('text_en')), C.info);
    await ch.send({ content: ping === 'everyone' ? '@everyone' : ping === 'here' ? '@here' : undefined, embeds: [e] });
    await ok(i, `Duyuru ${ch} kanalına gönderildi.`, `Announcement sent to ${ch}.`);
  },

  /* Ticket */
  async 'ticket-panel'(i) {
    await i.channel.send(ticketPanel());
    await ok(i, 'Ticket paneli gönderildi.', 'Ticket panel sent.');
  },

  async 'ticket-add'(i) {
    if (!i.channel.topic?.startsWith('ticket:')) return fail(i, 'Bu komut sadece ticket kanallarında kullanılır.', 'This command only works in ticket channels.');
    if (!isStaff(i.member)) return fail(i, ...NOPERM);
    const u = i.options.getUser('user');
    await i.channel.permissionOverwrites.edit(u.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
    await i.reply(`✅ ${u} ticketa eklendi.\n\n✅ ${u} was added to the ticket.`);
  },

  /* Moderasyon / Moderation */
  async ban(i) {
    const user = i.options.getUser('user');
    const reason = i.options.getString('reason') ?? 'No reason / Sebep yok';
    const m = await i.guild.members.fetch(user.id).catch(() => null);
    if (m) {
      const err = hierarchyError(i, m); if (err) return fail(i, ...err);
      if (!m.bannable) return fail(i, 'Bot bu kişiyi yasaklayamıyor (rol sıralaması).', 'The bot cannot ban this user (role hierarchy).');
    } else if (user.id === i.user.id) return fail(i, 'Kendini yasaklayamazsın.', 'You cannot ban yourself.');
    await i.guild.members.ban(user, { reason: `${i.user.username}: ${reason}` });
    await done(i, '🔨 Yasaklandı | Banned', `**Kullanıcı:** ${user.username}\n**Yetkili:** ${i.user}\n**Sebep:** ${reason}`, `**User:** ${user.username}\n**Moderator:** ${i.user}\n**Reason:** ${reason}`, C.err);
  },

  async unban(i) {
    const id = i.options.getString('user_id').trim();
    await i.guild.members.unban(id).catch(() => null);
    await done(i, '♻️ Yasak Kaldırıldı | Unbanned', `**ID:** ${id}\n**Yetkili:** ${i.user}`, `**ID:** ${id}\n**Moderator:** ${i.user}`);
  },

  async kick(i) {
    const m = i.options.getMember('user');
    const reason = i.options.getString('reason') ?? 'No reason / Sebep yok';
    if (!m) return fail(i, 'Kullanıcı sunucuda bulunamadı.', 'User not found in this server.');
    const err = hierarchyError(i, m); if (err) return fail(i, ...err);
    if (!m.kickable) return fail(i, 'Bot bu kişiyi atamıyor (rol sıralaması).', 'The bot cannot kick this user (role hierarchy).');
    await m.kick(`${i.user.username}: ${reason}`);
    await done(i, '👢 Atıldı | Kicked', `**Kullanıcı:** ${m.user.username}\n**Yetkili:** ${i.user}\n**Sebep:** ${reason}`, `**User:** ${m.user.username}\n**Moderator:** ${i.user}\n**Reason:** ${reason}`, C.warn);
  },

  async timeout(i) {
    const m = i.options.getMember('user');
    const minutes = i.options.getInteger('minutes');
    const reason = i.options.getString('reason') ?? 'No reason / Sebep yok';
    if (!m) return fail(i, 'Kullanıcı bulunamadı.', 'User not found.');
    const err = hierarchyError(i, m); if (err) return fail(i, ...err);
    if (!m.moderatable) return fail(i, 'Bot bu kişiyi susturamıyor.', 'The bot cannot timeout this user.');
    await m.timeout(minutes * 60000, `${i.user.username}: ${reason}`);
    await done(i, '🔇 Susturuldu | Timed Out', `**Kullanıcı:** ${m}\n**Süre:** ${minutes} dk\n**Yetkili:** ${i.user}\n**Sebep:** ${reason}`, `**User:** ${m}\n**Duration:** ${minutes} min\n**Moderator:** ${i.user}\n**Reason:** ${reason}`, C.warn);
  },

  async untimeout(i) {
    const m = i.options.getMember('user');
    if (!m) return fail(i, 'Kullanıcı bulunamadı.', 'User not found.');
    await m.timeout(null);
    await done(i, '🔊 Susturma Kaldırıldı | Timeout Removed', `**Kullanıcı:** ${m}\n**Yetkili:** ${i.user}`, `**User:** ${m}\n**Moderator:** ${i.user}`);
  },

  async warn(i) {
    const m = i.options.getMember('user');
    const reason = i.options.getString('reason');
    if (!m) return fail(i, 'Kullanıcı bulunamadı.', 'User not found.');
    const err = hierarchyError(i, m); if (err) return fail(i, ...err);
    const g = cfgOf(i.guild.id);
    const list = (g.warns[m.id] ??= []);
    list.push({ reason, by: i.user.id, at: Date.now() }); save();
    let xTr = ''; let xEn = '';
    if (list.length >= 3 && m.moderatable) {
      await m.timeout(3600000, '3 warnings').catch(() => {});
      xTr = '\n⚠️ 3 uyarıya ulaştı, 1 saat susturuldu.'; xEn = '\n⚠️ Reached 3 warnings, timed out for 1 hour.';
    }
    await done(i, '⚠️ Uyarı | Warning', `**Kullanıcı:** ${m}\n**Sebep:** ${reason}\n**Toplam uyarı:** ${list.length}\n**Yetkili:** ${i.user}${xTr}`, `**User:** ${m}\n**Reason:** ${reason}\n**Total warnings:** ${list.length}\n**Moderator:** ${i.user}${xEn}`, C.warn);
  },

  async warnings(i) {
    const u = i.options.getUser('user');
    const list = cfgOf(i.guild.id).warns[u.id] ?? [];
    const lines = list.map((w, n) => `**${n + 1}.** ${w.reason} — <@${w.by}> (<t:${Math.floor(w.at / 1000)}:R>)`).join('\n') || '—';
    await i.reply({ embeds: [emb(`⚠️ ${u.username}`, `**Toplam uyarı:** ${list.length}\n${lines}`, `**Total warnings:** ${list.length}`, C.warn)], flags: E });
  },

  async 'clear-warnings'(i) {
    const u = i.options.getUser('user');
    delete cfgOf(i.guild.id).warns[u.id]; save();
    await done(i, '🧽 Uyarılar Temizlendi | Warnings Cleared', `**Kullanıcı:** ${u}\n**Yetkili:** ${i.user}`, `**User:** ${u}\n**Moderator:** ${i.user}`);
  },

  async purge(i) {
    const amount = i.options.getInteger('amount');
    const u = i.options.getUser('user');
    await i.deferReply({ flags: E });
    let target = amount;
    if (u) {
      const fetched = await i.channel.messages.fetch({ limit: 100 });
      target = [...fetched.filter((m) => m.author.id === u.id).values()].slice(0, amount);
      if (!target.length) return i.editReply('❌ Silinecek mesaj bulunamadı.\n\n❌ No messages found to delete.');
    }
    const deleted = await i.channel.bulkDelete(target, true);
    await i.editReply(`🧹 ${deleted.size} mesaj silindi (14 günden eski mesajlar silinemez).\n\n🧹 Deleted ${deleted.size} messages (messages older than 14 days cannot be deleted).`);
    await log(i.guild, 'modLog', emb('🧹 Mesajlar Silindi | Messages Purged', `${i.channel} kanalında ${deleted.size} mesaj silindi. Yetkili: ${i.user}`, `${deleted.size} messages deleted in ${i.channel}. Moderator: ${i.user}`, C.warn));
  },

  async lock(i) {
    const ch = i.options.getChannel('channel') ?? i.channel;
    await setLock(i.guild, ch, true);
    await done(i, '🔒 Kanal Kilitlendi | Channel Locked', `${ch} yazmaya kapatıldı. Yetkili: ${i.user}`, `${ch} is now locked. Moderator: ${i.user}`, C.warn);
  },

  async unlock(i) {
    const ch = i.options.getChannel('channel') ?? i.channel;
    await setLock(i.guild, ch, false);
    await done(i, '🔓 Kanal Açıldı | Channel Unlocked', `${ch} yazmaya açıldı. Yetkili: ${i.user}`, `${ch} is now unlocked. Moderator: ${i.user}`);
  },

  async slowmode(i) {
    const s = i.options.getInteger('seconds');
    await i.channel.setRateLimitPerUser(s);
    await i.reply(s ? `🐢 Yavaş mod: **${s} sn**\n\n🐢 Slowmode: **${s}s**` : '⚡ Yavaş mod kapatıldı.\n\n⚡ Slowmode turned off.');
  },
};

/* ───────────────────────── Olaylar / Events ───────────────────────── */
const registerGuild = (g) => g.commands.set(commands).catch((e) => console.error(`[${g.name}] command error:`, e.message));

client.once(Events.ClientReady, async (c) => {
  console.log(`✅ ${c.user.tag} aktif / online`);
  c.user.setActivity('Tecton Studios', { type: ActivityType.Watching });
  for (const g of c.guilds.cache.values()) {
    await g.channels.fetch().catch(() => {});
    await g.roles.fetch().catch(() => {});
    await loadRemote(g);
    discover(g);
    await registerGuild(g);
  }
  save();
  setInterval(() => tick().catch((e) => console.error('tick:', e.message)), 60000);
  tick().catch(() => {});
});
client.on(Events.GuildCreate, registerGuild);

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (!i.guild) return;
    if (i.isChatInputCommand()) return await handlers[i.commandName]?.(i);
    if (i.isStringSelectMenu() && i.customId === 'ticket_type') return await openTicket(i);
    if (i.isButton() && i.customId === 'ticket_close') return await closeTicket(i);
  } catch (e) {
    console.error(e);
    const msg = '❌ Bir hata oluştu. Bot rolünün diğer rollerin üstünde olduğundan emin ol.\n\n❌ An error occurred. Make sure the bot role is above the other roles.';
    if (i.deferred || i.replied) i.editReply({ content: msg }).catch(() => {});
    else i.reply({ content: msg, flags: E }).catch(() => {});
  }
});

// Gelen - Giden kanalı / Join - Leave channel
client.on(Events.GuildMemberAdd, async (m) => {
  if (m.user.bot) return;
  const cfg = cfgOf(m.guild.id);
  if (cfg.roles.member) await m.roles.add(cfg.roles.member).catch(() => {});
  const ch = m.guild.channels.cache.get(cfg.channels.joinLeave);
  if (ch) {
    await ch.send({ embeds: [emb('👋 Hoş Geldin | Welcome',
      `${m} Tecton Studios sunucusuna hoş geldin! **${m.guild.memberCount}.** üyemizsin. Kuralları okumayı unutma!`,
      `${m} welcome to Tecton Studios! You are member **#${m.guild.memberCount}**. Don't forget to read the rules!`, C.ok)] }).catch(() => {});
  }
});

client.on(Events.GuildMemberRemove, async (m) => {
  if (m.user.bot) return;
  const ch = m.guild.channels.cache.get(cfgOf(m.guild.id).channels.joinLeave);
  if (ch) {
    await ch.send({ embeds: [emb('🚪 Görüşürüz | Goodbye',
      `**${m.user.username}** sunucudan ayrıldı. Kalan üye sayısı: **${m.guild.memberCount}**.`,
      `**${m.user.username}** left the server. Members left: **${m.guild.memberCount}**.`, C.err)] }).catch(() => {});
  }
});

client.login(process.env.DISCORD_TOKEN);
