const http = require("http");
const port = process.env.PORT || 3000;

http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("1");
}).listen(port, () => {
  console.log(`HTTP sunucusu ${port} portunda dinleniyor`);
});

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, PermissionFlagsBits: P, ChannelType, SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, Events, MessageFlags,
  AttachmentBuilder, ActivityType, AutoModerationRuleEventType, AutoModerationRuleTriggerType,
  AutoModerationActionType, ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

/* ───────────────────────── Dil yardımcıları (önce Türkçe, sonra İngilizce) ───────────────────────── */
const E = MessageFlags.Ephemeral;
const C = { ok: 0x2ecc71, err: 0xe74c3c, info: 0x3498db, warn: 0xf1c40f };
const bi = (tr, en) => `${tr}\n\n${en}`;
const emb = (title, tr, en, color = C.info) =>
  new EmbedBuilder().setTitle(title).setDescription(bi(tr, en)).setColor(color).setTimestamp().setFooter({ text: 'Tecton Studios' });
const two = (icon, tr, en) => (en && en !== tr ? `${icon} ${tr}\n\n${icon} ${en}` : `${icon} ${tr}`);
const fail = (i, tr, en) => {
  const p = { content: two('❌', tr, en) };
  return (i.deferred || i.replied) ? i.editReply(p) : i.reply({ ...p, flags: E });
};
const ok = (i, tr, en) => i.reply({ content: two('✅', tr, en), flags: E });
const NOPERM = ['Bu komutu kullanma yetkin yok.', 'You do not have permission to use this command.'];
const NOSETUP = ['Önce /kurulum komutu çalıştırılmalı.', 'Please run /kurulum first.'];
/* Kullanıcıya gösterilecek hata (merkezi catch bunu ❌ olarak yanıtlar) */
class UErr extends Error { constructor(tr, en) { super(tr); this.tr = tr; this.en = en; } }
const need = (cond, tr, en) => { if (!cond) throw new UErr(tr, en); };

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
  g.noteIdx ??= 0; g.lastPost ??= 0; g.progress ??= null; g.panel ??= {}; g.app ??= {}; g.apps ??= {};
  g.games ??= {};
  if (!g.gamesMigrated) { // eski tek oyun (g.game) -> g.games
    g.gamesMigrated = true;
    if ((g.game.universeId || g.game.name) && !Object.keys(g.games).length) {
      const gid = newGameId();
      g.games[gid] = { id: gid, name: g.game.name || '', universeId: g.game.universeId || '', statsChannel: g.game.statsChannel || null, statsMessage: g.game.statsMessage || null };
    }
  }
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
const isAdmin = (m) => m.permissions.has(P.Administrator) || hasRole(m, ['founder', 'admin']);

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
  { name: '📰 UPDATES', access: 'public', key: 'updatesCategory', channels: [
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
  { name: '📝 APPLICATIONS', access: 'public', key: 'appCategory', channels: [
    { type: 'text', name: '📝・staff-application', key: 'appPanel', readonly: true, post: 'application' },
    { type: 'text', name: '📋・application-result', key: 'appResult', readonly: true },
    { type: 'text', name: '🔐・application-review', key: 'appReview', founderOnly: true },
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
  { name: '🔒 STAFF', access: 'staff', key: 'staffCategory', channels: [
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
  const panel = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === '🛠・yonetim-paneli');
  if (panel) cfg.channels.panel = panel.id;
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
        if (def.founderOnly) {
          await ch.permissionOverwrites.edit(guild.roles.everyone.id, { ViewChannel: false });
          await ch.permissionOverwrites.edit(R.founder, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
        }
      }
      if (def.key) cfg.channels[def.key] = ch.id;
      if (def.post === 'rules') await postIfEmpty(ch, { embeds: [rulesEmbed()] });
      if (def.post === 'ticket') await postIfEmpty(ch, ticketPanel());
      if (def.post === 'application') await postIfEmpty(ch, appPanelPayload(guild));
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
async function done(i, title, tr, en, color = C.ok, eph = false) {
  const e = emb(title, tr, en, color);
  if (i.deferred || i.replied) await i.editReply({ embeds: [e] });
  else await i.reply({ embeds: [e], flags: eph ? E : undefined });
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
const DEFAULT_POST_MIN = Number(process.env.UPDATE_INTERVAL_MINUTES) || 60;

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
  const gl = Object.values(g.games);
  const infos = (await Promise.all(gl.map(async (gm) => ({ gm, gi: await fetchGameInfo(gm.universeId).catch(() => null) })))).filter((x) => x.gi);
  const note = g.notes.length ? g.notes[g.noteIdx % g.notes.length] : null;
  if (!infos.length && !g.progress && !note) return null;

  const name = gl.length === 1 ? (gl[0].name || infos[0]?.gi.info.name || 'Tecton Studios') : 'Tecton Studios';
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
  const n = (x) => Number(x ?? 0).toLocaleString('en-US');
  const links = [];
  for (const { gm, gi } of infos) {
    const up = gi.votes?.upVotes ?? 0; const down = gi.votes?.downVotes ?? 0;
    const rating = up + down ? `${Math.round((up / (up + down)) * 100)}%` : '—';
    e.addFields({
      name: `🎮 ${gm.name || gi.info.name}`.slice(0, 256),
      value: `👥 ${n(gi.info.playing)} · 👁 ${n(gi.info.visits)} · ⭐ ${n(gi.info.favoritedCount)} · 👍 ${rating}`,
    });
    if (gi.info.rootPlaceId) {
      links.push(new ButtonBuilder().setLabel(infos.length > 1 ? `Oyna: ${gm.name || gi.info.name}`.slice(0, 80) : 'Oyna / Play')
        .setStyle(ButtonStyle.Link).setURL(`https://www.roblox.com/games/${gi.info.rootPlaceId}`));
    }
  }
  if (infos.length === 1 && infos[0].gi.icon) e.setThumbnail(infos[0].gi.icon);
  if (links.length) components.push(new ActionRowBuilder().addComponents(...links.slice(0, 5)));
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
    const mins = g.postMinutes ?? DEFAULT_POST_MIN;
    if (!mins || !g.channels.gameUpdates || Date.now() - g.lastPost < mins * 60000) continue;
    await postUpdate(guild).catch((e) => console.error('Update post failed:', e.message));
  }
}

/* ───────────────────────── Ortak yardımcılar (komut + panel) ───────────────────────── */
const idOf = (s) => (String(s ?? '').match(/\d{15,22}/) || [])[0];
const num = (s) => Number(String(s ?? '').replace(/[^\d-]/g, ''));
const NOREASON = 'Sebep yok / No reason';
const ROLE_KEYS = [...TEAM, 'member', 'mod'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const slug = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'oyun';

async function pickUser(i, s) {
  const id = idOf(s);
  need(id, 'Geçerli bir kullanıcı ID\'si veya etiketi gir.');
  const u = await client.users.fetch(id).catch(() => null);
  need(u, 'Bu ID ile bir Discord kullanıcısı bulunamadı.');
  return u;
}
async function pickMember(i, s) {
  const id = idOf(s);
  need(id, 'Geçerli bir kullanıcı ID\'si veya etiketi gir.');
  const m = await i.guild.members.fetch(id).catch(() => null);
  need(m, 'Bu kullanıcı sunucuda bulunamadı.');
  return m;
}
function pickChannel(i, s) {
  const id = idOf(s);
  let ch = id && i.guild.channels.cache.get(id);
  if (!ch) {
    const n = String(s ?? '').replace(/^#/, '').toLowerCase().trim();
    if (n) ch = i.guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name.includes(n));
  }
  need(ch && ch.type === ChannelType.GuildText, 'Metin kanalı bulunamadı. #kanal etiketi, ID veya kanal adı yaz.');
  return ch;
}
async function clearBotMessages(ch) {
  const old = await ch.messages.fetch({ limit: 50 }).catch(() => null);
  if (!old) return;
  for (const m of old.values()) if (m.author.id === client.user.id) await m.delete().catch(() => {});
}

/* ───────────────────────── Moderasyon çekirdeği (slash + panel ortak) ─────────────────────────
   Her fonksiyon [başlık, TR, EN, renk] döndürür; hata olursa UErr fırlatır. */
const mod = {
  async ban(i, user, reason) {
    reason ||= NOREASON;
    const m = await i.guild.members.fetch(user.id).catch(() => null);
    if (m) {
      const err = hierarchyError(i, m); if (err) throw new UErr(...err);
      need(m.bannable, 'Bot bu kişiyi yasaklayamıyor (rol sıralaması).', 'The bot cannot ban this user (role hierarchy).');
    } else need(user.id !== i.user.id, 'Kendini yasaklayamazsın.', 'You cannot ban yourself.');
    await i.guild.members.ban(user, { reason: `${i.user.username}: ${reason}` });
    return ['🔨 Yasaklandı | Banned', `**Kullanıcı:** ${user.username}\n**Yetkili:** ${i.user}\n**Sebep:** ${reason}`, `**User:** ${user.username}\n**Moderator:** ${i.user}\n**Reason:** ${reason}`, C.err];
  },
  async unban(i, id) {
    await i.guild.members.unban(id).catch(() => { throw new UErr('Bu ID yasaklılar listesinde yok.', 'This ID is not in the ban list.'); });
    return ['♻️ Yasak Kaldırıldı | Unbanned', `**ID:** ${id}\n**Yetkili:** ${i.user}`, `**ID:** ${id}\n**Moderator:** ${i.user}`, C.ok];
  },
  async kick(i, m, reason) {
    reason ||= NOREASON;
    need(m, 'Kullanıcı sunucuda bulunamadı.', 'User not found in this server.');
    const err = hierarchyError(i, m); if (err) throw new UErr(...err);
    need(m.kickable, 'Bot bu kişiyi atamıyor (rol sıralaması).', 'The bot cannot kick this user (role hierarchy).');
    await m.kick(`${i.user.username}: ${reason}`);
    return ['👢 Atıldı | Kicked', `**Kullanıcı:** ${m.user.username}\n**Yetkili:** ${i.user}\n**Sebep:** ${reason}`, `**User:** ${m.user.username}\n**Moderator:** ${i.user}\n**Reason:** ${reason}`, C.warn];
  },
  async timeout(i, m, minutes, reason) {
    reason ||= NOREASON;
    need(m, 'Kullanıcı bulunamadı.', 'User not found.');
    need(minutes >= 1 && minutes <= 40320, 'Süre 1 ile 40320 dakika arasında olmalı.', 'Duration must be between 1 and 40320 minutes.');
    const err = hierarchyError(i, m); if (err) throw new UErr(...err);
    need(m.moderatable, 'Bot bu kişiyi susturamıyor.', 'The bot cannot timeout this user.');
    await m.timeout(minutes * 60000, `${i.user.username}: ${reason}`);
    return ['🔇 Susturuldu | Timed Out', `**Kullanıcı:** ${m}\n**Süre:** ${minutes} dk\n**Yetkili:** ${i.user}\n**Sebep:** ${reason}`, `**User:** ${m}\n**Duration:** ${minutes} min\n**Moderator:** ${i.user}\n**Reason:** ${reason}`, C.warn];
  },
  async untimeout(i, m) {
    need(m, 'Kullanıcı bulunamadı.', 'User not found.');
    await m.timeout(null);
    return ['🔊 Susturma Kaldırıldı | Timeout Removed', `**Kullanıcı:** ${m}\n**Yetkili:** ${i.user}`, `**User:** ${m}\n**Moderator:** ${i.user}`, C.ok];
  },
  async warn(i, m, reason) {
    need(m, 'Kullanıcı bulunamadı.', 'User not found.');
    need(reason, 'Bir sebep yazmalısın.', 'You must provide a reason.');
    const err = hierarchyError(i, m); if (err) throw new UErr(...err);
    const list = (cfgOf(i.guild.id).warns[m.id] ??= []);
    list.push({ reason, by: i.user.id, at: Date.now() }); save();
    let xTr = ''; let xEn = '';
    if (list.length >= 3 && m.moderatable) {
      await m.timeout(3600000, '3 warnings').catch(() => {});
      xTr = '\n⚠️ 3 uyarıya ulaştı, 1 saat susturuldu.'; xEn = '\n⚠️ Reached 3 warnings, timed out for 1 hour.';
    }
    return ['⚠️ Uyarı | Warning', `**Kullanıcı:** ${m}\n**Sebep:** ${reason}\n**Toplam uyarı:** ${list.length}\n**Yetkili:** ${i.user}${xTr}`, `**User:** ${m}\n**Reason:** ${reason}\n**Total warnings:** ${list.length}\n**Moderator:** ${i.user}${xEn}`, C.warn];
  },
  async clearWarns(i, u) {
    delete cfgOf(i.guild.id).warns[u.id]; save();
    return ['🧽 Uyarılar Temizlendi | Warnings Cleared', `**Kullanıcı:** ${u}\n**Yetkili:** ${i.user}`, `**User:** ${u}\n**Moderator:** ${i.user}`, C.ok];
  },
  async lock(i, ch, lock) {
    await setLock(i.guild, ch, lock);
    return lock
      ? ['🔒 Kanal Kilitlendi | Channel Locked', `${ch} yazmaya kapatıldı. Yetkili: ${i.user}`, `${ch} is now locked. Moderator: ${i.user}`, C.warn]
      : ['🔓 Kanal Açıldı | Channel Unlocked', `${ch} yazmaya açıldı. Yetkili: ${i.user}`, `${ch} is now unlocked. Moderator: ${i.user}`, C.ok];
  },
  async slowmode(i, ch, s) {
    need(s >= 0 && s <= 21600, 'Süre 0 ile 21600 saniye arasında olmalı.', 'Value must be between 0 and 21600 seconds.');
    await ch.setRateLimitPerUser(s);
    return ['🐢 Yavaş Mod | Slowmode', s ? `${ch} için yavaş mod: **${s} sn**` : `${ch} için yavaş mod kapatıldı.`, s ? `Slowmode for ${ch}: **${s}s**` : `Slowmode turned off for ${ch}.`, C.info];
  },
  async role(i, m, key, add) {
    need(m, 'Kullanıcı bulunamadı.');
    need(ROLE_KEYS.includes(key), `Geçersiz rol. Kullanılabilir: ${ROLE_KEYS.join(', ')}`);
    const role = i.guild.roles.cache.get(cfgOf(i.guild.id).roles[key]);
    need(role, 'Bu rol sunucuda yok. Önce kurulumu çalıştır.', 'That role does not exist. Run the setup first.');
    need(role.editable, 'Bot bu rolü yönetemiyor. Bot rolü bu rolün üstünde olmalı.', 'The bot cannot manage this role. The bot role must be above it.');
    const err = hierarchyError(i, m); if (err) throw new UErr(...err);
    await (add ? m.roles.add(role) : m.roles.remove(role));
    return add
      ? ['🎭 Rol Verildi | Role Added', `**Kullanıcı:** ${m}\n**Rol:** ${role}\n**Yetkili:** ${i.user}`, `**User:** ${m}\n**Role:** ${role}\n**Moderator:** ${i.user}`, C.ok]
      : ['🎭 Rol Alındı | Role Removed', `**Kullanıcı:** ${m}\n**Rol:** ${role}\n**Yetkili:** ${i.user}`, `**User:** ${m}\n**Role:** ${role}\n**Moderator:** ${i.user}`, C.warn];
  },
};

async function purgeCore(i, ch, amount, user) {
  need(amount >= 1 && amount <= 100, 'Miktar 1 ile 100 arasında olmalı.', 'Amount must be between 1 and 100.');
  let target = amount;
  if (user) {
    const fetched = await ch.messages.fetch({ limit: 100 });
    target = [...fetched.filter((m) => m.author.id === user.id).values()].slice(0, amount);
    need(target.length, 'Silinecek mesaj bulunamadı.', 'No messages found to delete.');
  }
  const deleted = await ch.bulkDelete(target, true);
  await log(i.guild, 'modLog', emb('🧹 Mesajlar Silindi | Messages Purged', `${ch} kanalında ${deleted.size} mesaj silindi. Yetkili: ${i.user}`, `${deleted.size} messages deleted in ${ch}. Moderator: ${i.user}`, C.warn));
  return deleted.size;
}

const warningsEmbed = (guild, u) => {
  const list = cfgOf(guild.id).warns[u.id] ?? [];
  const lines = list.map((w, n) => `**${n + 1}.** ${w.reason} — <@${w.by}> (<t:${Math.floor(w.at / 1000)}:R>)`).join('\n') || '—';
  return emb(`⚠️ ${u.username}`, `**Toplam uyarı:** ${list.length}\n${lines}`, `**Total warnings:** ${list.length}`, C.warn);
};

async function sendAnnouncement(guild, { title, tr, en, ping }) {
  const ch = guild.channels.cache.get(cfgOf(guild.id).channels.announcements);
  need(ch, ...NOSETUP);
  const fix = (s) => s.replace(/\\n/g, '\n');
  const e = emb(title || '📢 Duyuru | Announcement', fix(tr), fix(en), C.info);
  await ch.send({ content: ping === 'everyone' ? '@everyone' : ping === 'here' ? '@here' : undefined, embeds: [e] });
  return ch;
}

async function runAutomod(guild) {
  const cfg = cfgOf(guild.id);
  const exempt = STAFF.map((k) => cfg.roles[k]).filter(Boolean);
  const actions = (msg) => {
    const a = [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage: msg } }];
    if (cfg.channels.modLog && guild.channels.cache.has(cfg.channels.modLog))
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
  const existing = await guild.autoModerationRules.fetch();
  const made = []; const failed = [];
  for (const d of defs) {
    if (existing.some((r) => r.name === d.name)) continue;
    try {
      await guild.autoModerationRules.create({
        name: d.name, eventType: AutoModerationRuleEventType.MessageSend, triggerType: d.triggerType,
        triggerMetadata: d.triggerMetadata, actions: actions(d.msg), exemptRoles: exempt, enabled: true,
      });
      made.push(d.name);
    } catch (e) { failed.push(`${d.name}: ${e.message}`); }
  }
  return { made, failed };
}

/* ───────────────────────── Oyun verisi embed'i + canlı istatistik odaları (çoklu oyun) ─────────────────────────
   Her oyun g.games[id] altında tutulur: { id, name, universeId, statsChannel, statsMessage }.
   Her oyunun kendi canlı istatistik kanalı vardır. Güncelleme süresi (g.game.statsInterval) tüm odalar için ortaktır. */
const MAX_GAMES = 5;
const gamesOf = (g) => Object.values(g.games);
const newGameId = () => `g${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const live = new Map(); // "guildId:gameId" -> { last, prev, peak, lastGi, busy }  (sadece bellekte, db'yi şişirmez)
const liveKey = (guild, gm) => `${guild.id}:${gm.id}`;
const liveState = (key) => { if (!live.has(key)) live.set(key, { last: 0, prev: null, peak: 0, lastGi: null, busy: false }); return live.get(key); };
const fmt = (x) => Number(x ?? 0).toLocaleString('en-US');
const ts = (iso, style) => { const t = Date.parse(iso); return t ? `<t:${Math.floor(t / 1000)}:${style}>` : '—'; };

function statsEmbed(gm, gi, opt = {}) {
  const name = gm.name || gi.info.name || 'Roblox';
  const up = gi.votes?.upVotes ?? 0; const down = gi.votes?.downVotes ?? 0;
  const playing = Number(gi.info.playing ?? 0);
  const trend = opt.trend ? ` (${opt.trend > 0 ? '▲ +' : '▼ '}${fmt(opt.trend)})` : '';
  const desc = (gi.info.description || '').trim().replace(/\n{2,}/g, '\n').slice(0, 280);
  const e = new EmbedBuilder()
    .setTitle(`📊 ${name} — ${opt.live ? 'Canlı İstatistikler | Live Stats' : 'Oyun Verileri | Game Stats'}`)
    .setColor(playing > 0 ? C.ok : C.info)
    .setTimestamp()
    .setFooter({ text: 'Tecton Studios' });
  const lines = [];
  if (desc) lines.push(`>>> ${desc}`);
  if (opt.live) lines.push(`🔄 Her **${opt.seconds} sn**'de bir otomatik güncellenir.\n🔄 Updates automatically every **${opt.seconds}s**.`);
  if (opt.stale) lines.push('⚠️ Roblox\'tan veri alınamadı, son bilinen veriler gösteriliyor.\n⚠️ Could not reach Roblox, showing the last known data.');
  e.setDescription(lines.join('\n\n') || null);
  e.addFields(
    { name: '👥 Oynayan | Playing', value: `**${fmt(playing)}**${trend}`, inline: true },
    { name: '📈 Zirve | Peak (session)', value: fmt(Math.max(opt.peak ?? 0, playing)), inline: true },
    { name: '🧑‍🤝‍🧑 Maks. Oyuncu | Max players', value: fmt(gi.info.maxPlayers), inline: true },
    { name: '👁 Ziyaret | Visits', value: fmt(gi.info.visits), inline: true },
    { name: '⭐ Favori | Favorites', value: fmt(gi.info.favoritedCount), inline: true },
    { name: '👍 Beğeni | Rating', value: up + down ? `**${Math.round((up / (up + down)) * 100)}%** (👍 ${fmt(up)} · 👎 ${fmt(down)})` : '—', inline: true },
    { name: '🎭 Tür | Genre', value: gi.info.genre || '—', inline: true },
    { name: '🗓 Oluşturulma | Created', value: ts(gi.info.created, 'D'), inline: true },
    { name: '🛠 Son Güncelleme | Updated', value: ts(gi.info.updated, 'R'), inline: true },
  );
  if (gi.info.creator?.name) e.addFields({ name: '👤 Yapımcı | Creator', value: String(gi.info.creator.name), inline: true });
  if (gi.icon) e.setThumbnail(gi.icon);
  const components = gi.info.rootPlaceId ? [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel('Oyna / Play').setStyle(ButtonStyle.Link).setURL(`https://www.roblox.com/games/${gi.info.rootPlaceId}`),
  )] : [];
  return { embeds: [e], components };
}

async function updateLive(guild, gm, force = false) {
  if (!gm?.statsChannel) return;
  const g = cfgOf(guild.id);
  const st = liveState(liveKey(guild, gm));
  if (st.busy && !force) return;
  st.busy = true; st.last = Date.now();
  try {
    const ch = guild.channels.cache.get(gm.statsChannel);
    if (!ch) { gm.statsChannel = null; gm.statsMessage = null; save(); return; }
    const seconds = g.game.statsInterval || 60;
    let gi = await fetchGameInfo(gm.universeId).catch(() => null);
    let stale = false;
    if (!gi && st.lastGi) { gi = st.lastGi; stale = true; }
    let payload;
    if (gi) {
      const playing = Number(gi.info.playing ?? 0);
      const trend = st.prev == null ? 0 : playing - st.prev;
      st.prev = playing; st.peak = Math.max(st.peak, playing); st.lastGi = gi;
      payload = statsEmbed(gm, gi, { live: true, seconds, trend, peak: st.peak, stale });
    } else {
      payload = { embeds: [emb('📊 İstatistikler | Stats',
        'Oyun verisi henüz alınamıyor. Oyun herkese açık değilse yayınlandığında istatistikler burada görünecek.',
        'Game data is not available yet. If the game is not public, stats will appear here once it is published.', C.warn)], components: [] };
    }
    let sent = false;
    if (gm.statsMessage) {
      try { await ch.messages.edit(gm.statsMessage, payload); sent = true; } catch { /* mesaj silinmiş */ }
    }
    if (!sent) { const m = await ch.send(payload); gm.statsMessage = m.id; save(); }
  } finally { st.busy = false; }
}

async function ensureStatsRoom(guild, gm) {
  const cfg = cfgOf(guild.id);
  const gi = await fetchGameInfo(gm.universeId).catch(() => null);
  const name = gm.name || gi?.info.name;
  need(name, 'Önce oyun adını veya Universe ID / Place ID gir.', 'Set the game name or Universe ID / Place ID first.');
  const wanted = `📊・${slug(name)}`;
  await guild.channels.fetch().catch(() => {});
  let ch = guild.channels.cache.get(gm.statsChannel)
    || guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === wanted);
  if (!ch) {
    ch = await guild.channels.create({
      name: wanted, type: ChannelType.GuildText, parent: cfg.channels.updatesCategory || undefined,
      topic: `Canlı oyun istatistikleri • Live stats • ${name}`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, allow: [P.ViewChannel, P.ReadMessageHistory], deny: [P.SendMessages, P.AddReactions, P.CreatePublicThreads] },
        { id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory] },
      ],
      reason: 'Tecton Studios live stats room',
    });
  } else if (ch.name !== wanted) await ch.setName(wanted).catch(() => {});
  if (ch.id !== gm.statsChannel) gm.statsMessage = null;
  gm.statsChannel = ch.id;
  save();
  await updateLive(guild, gm, true);
  return ch;
}

async function liveTick() {
  for (const guild of client.guilds.cache.values()) {
    const g = cfgOf(guild.id);
    const every = (g.game.statsInterval || 60) * 1000 - 2500;
    for (const gm of gamesOf(g)) {
      if (!gm.statsChannel) continue;
      if (Date.now() - liveState(liveKey(guild, gm)).last < every) continue;
      await updateLive(guild, gm).catch((e) => console.error('live:', e.message));
    }
  }
}

/* Yeni oyun ekler (id yok) ya da mevcut oyunu düzenler (id var). Kaydedince oyunun adıyla kanal açılır / yeniden adlandırılır. */
async function applyGame(i, id, name, universeIn, placeId) {
  const g = cfgOf(i.guild.id);
  const old = id ? g.games[id] : null;
  need(!id || old, 'Bu oyun artık listede yok.', 'This game is no longer in the list.');
  need(old || gamesOf(g).length < MAX_GAMES, `En fazla ${MAX_GAMES} oyun eklenebilir.`, `You can add up to ${MAX_GAMES} games.`);

  let universeId = (universeIn || '').trim();
  if (!universeId && placeId) {
    try { universeId = String((await getJson(`https://apis.roblox.com/universes/v1/places/${placeId.trim()}/universe`)).universeId); }
    catch { throw new UErr('Place ID ile Universe ID bulunamadı.', 'Could not find a Universe ID for that Place ID.'); }
  }
  name = (name || '').trim();
  need(name || universeId, 'En az bir bilgi gir: oyun adı, Universe ID veya Place ID.', 'Enter at least one value: game name, Universe ID or Place ID.');
  const dup = universeId && gamesOf(g).find((x) => x.universeId === universeId && x.id !== old?.id);
  need(!dup, `Bu Universe ID zaten ekli: **${dup?.name || dup?.universeId}**. Değiştirmek için Düzenle'yi kullan.`, `This Universe ID is already added: **${dup?.name || dup?.universeId}**.`);

  const gm = old || { id: newGameId(), name: '', universeId: '', statsChannel: null, statsMessage: null };
  if (name) gm.name = name;
  if (universeId) gm.universeId = universeId;
  g.games[gm.id] = gm;
  save();
  const gi = await fetchGameInfo(gm.universeId);
  if (!gm.name && gi) { gm.name = gi.info.name; save(); }

  let room = null; let roomErr = null;
  try { room = await ensureStatsRoom(i.guild, gm); } catch (e) { roomErr = e.message; }
  refreshPanel(i.guild, { only: ['game'] }).catch(() => {});

  const sec = g.game.statsInterval || 60;
  const label = gm.name || gi?.info.name || gm.universeId;
  const tr = [gi ? `✅ ${old ? 'Oyun güncellendi' : 'Oyun eklendi'}: **${label}** (şu an ${gi.info.playing ?? 0} oyuncu).` : `✅ **${label}** kaydedildi. Oyun henüz herkese açık değilse istatistikler yayınlandıktan sonra görünür.`];
  const en = [gi ? `✅ ${old ? 'Game updated' : 'Game added'}: **${label}** (${gi.info.playing ?? 0} playing now).` : `✅ **${label}** saved. If the game is not public yet, stats will appear after it is published.`];
  if (room) { tr.push(`📊 Canlı istatistik odası: ${room} (her ${sec} sn'de güncellenir)`); en.push(`📊 Live stats room: ${room} (updates every ${sec}s)`); }
  if (roomErr) { tr.push(`⚠️ İstatistik odası kurulamadı: ${roomErr}`); en.push(`⚠️ Could not set up the stats room: ${roomErr}`); }
  await i.editReply({ content: `${tr.join('\n')}\n\n${en.join('\n')}` });
}

/* ───────────────────────── Komut tanımları ───────────────────────── */
const S = (n, d) => new SlashCommandBuilder().setName(n).setDescription(d);
const uOpt = (o) => o.setName('kullanici').setDescription('Kullanıcı').setRequired(true);
const commands = [
  S('yardim', 'Tüm komutları gösterir'),
  S('kurulum', 'Rolleri, kanalları, izinleri, kuralları ve ticket panelini kurar').setDefaultMemberPermissions(P.Administrator),
  S('otomod', 'Davet linki, spam ve toplu etiket korumasını açar').setDefaultMemberPermissions(P.Administrator),
  S('yonetim', 'Sadece Admin ve üstünün görebildiği yönetim panelini açar').setDefaultMemberPermissions(P.ManageChannels),

  // Oyun
  S('oyun-bilgi', 'Eklenen oyunların anlık verilerini embed olarak gösterir'),
  S('oyun-ayarla', 'Yeni oyun ekler ve adıyla canlı istatistik odası açar (yetkili)')
    .addStringOption((o) => o.setName('isim').setDescription('Oyun adı'))
    .addStringOption((o) => o.setName('universe_id').setDescription('Roblox Universe ID'))
    .addStringOption((o) => o.setName('place_id').setDescription('Roblox Place ID (Universe ID otomatik bulunur)')),
  S('ilerleme', 'Saatlik güncellemede görünen geliştirme ilerlemesini ayarlar (ekip)')
    .addIntegerOption((o) => o.setName('yuzde').setDescription('0-100').setRequired(true).setMinValue(0).setMaxValue(100))
    .addStringOption((o) => o.setName('odak_tr').setDescription('Neyle uğraşıyorsun? (Türkçe)').setRequired(true).setMaxLength(200))
    .addStringOption((o) => o.setName('odak_en').setDescription('Neyle uğraşıyorsun? (İngilizce)').setRequired(true).setMaxLength(200)),
  S('gelistirici-notu', 'Saatlik güncellemede dönen geliştirici notlarını yönetir (ekip)')
    .addSubcommand((s) => s.setName('ekle').setDescription('Not ekle')
      .addStringOption((o) => o.setName('metin_tr').setDescription('Not (Türkçe)').setRequired(true).setMaxLength(300))
      .addStringOption((o) => o.setName('metin_en').setDescription('Not (İngilizce)').setRequired(true).setMaxLength(300)))
    .addSubcommand((s) => s.setName('sil').setDescription('Not sil')
      .addIntegerOption((o) => o.setName('numara').setDescription('Not numarası').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('liste').setDescription('Notları listele')),
  S('guncelleme-paylas', 'Oyun güncellemesini hemen paylaşır (ekip)'),
  S('duyuru', 'İki dilli duyuru gönderir (yetkili)')
    .addStringOption((o) => o.setName('metin_tr').setDescription('Metin (Türkçe). Yeni satır için \\n yaz').setRequired(true).setMaxLength(1500))
    .addStringOption((o) => o.setName('metin_en').setDescription('Metin (İngilizce). Yeni satır için \\n yaz').setRequired(true).setMaxLength(1500))
    .addStringOption((o) => o.setName('baslik').setDescription('Başlık').setMaxLength(100))
    .addStringOption((o) => o.setName('etiket').setDescription('Kimi etiketleyeyim?')
      .addChoices({ name: 'Kimseyi', value: 'none' }, { name: '@everyone', value: 'everyone' }, { name: '@here', value: 'here' })),

  // Ticket
  S('ticket-paneli', 'Ticket panelini bu kanala gönderir').setDefaultMemberPermissions(P.Administrator),
  S('ticket-ekle', 'Bu ticketa bir kullanıcı ekler').addUserOption(uOpt),

  // Moderasyon
  S('ban', 'Kullanıcıyı yasaklar').setDefaultMemberPermissions(P.BanMembers)
    .addUserOption(uOpt).addStringOption((o) => o.setName('sebep').setDescription('Sebep')),
  S('banac', 'Kullanıcının yasağını kaldırır').setDefaultMemberPermissions(P.BanMembers)
    .addStringOption((o) => o.setName('kullanici_id').setDescription('Kullanıcı ID').setRequired(true)),
  S('at', 'Kullanıcıyı sunucudan atar').setDefaultMemberPermissions(P.KickMembers)
    .addUserOption(uOpt).addStringOption((o) => o.setName('sebep').setDescription('Sebep')),
  S('sustur', 'Kullanıcıyı susturur (timeout)').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption(uOpt)
    .addIntegerOption((o) => o.setName('dakika').setDescription('Dakika').setRequired(true).setMinValue(1).setMaxValue(40320))
    .addStringOption((o) => o.setName('sebep').setDescription('Sebep')),
  S('susturma-kaldir', 'Susturmayı kaldırır').setDefaultMemberPermissions(P.ModerateMembers).addUserOption(uOpt),
  S('uyar', 'Kullanıcıyı uyarır (3 uyarı = 1 saat susturma)').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption(uOpt).addStringOption((o) => o.setName('sebep').setDescription('Sebep').setRequired(true)),
  S('uyarilar', 'Kullanıcının uyarılarını gösterir').setDefaultMemberPermissions(P.ModerateMembers).addUserOption(uOpt),
  S('uyarilari-temizle', 'Kullanıcının tüm uyarılarını siler').setDefaultMemberPermissions(P.ModerateMembers).addUserOption(uOpt),
  S('temizle', 'Mesajları siler').setDefaultMemberPermissions(P.ManageMessages)
    .addIntegerOption((o) => o.setName('miktar').setDescription('1-100').setRequired(true).setMinValue(1).setMaxValue(100))
    .addUserOption((o) => o.setName('kullanici').setDescription('Sadece bu kullanıcının mesajlarını sil')),
  S('kilitle', 'Kanalı yazmaya kapatır').setDefaultMemberPermissions(P.ManageChannels)
    .addChannelOption((o) => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText)),
  S('kilit-ac', 'Kanalı yazmaya açar').setDefaultMemberPermissions(P.ManageChannels)
    .addChannelOption((o) => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText)),
  S('yavas-mod', 'Bu kanal için yavaş modu ayarlar').setDefaultMemberPermissions(P.ManageChannels)
    .addIntegerOption((o) => o.setName('saniye').setDescription('0 = kapalı').setRequired(true).setMinValue(0).setMaxValue(21600)),
].map((c) => c.toJSON());

/* ───────────────────────── Slash komut işleyicileri ───────────────────────── */
const handlers = {
  async yardim(i) {
    const lines = commands.map((c) => `${c.default_member_permissions != null ? '🔒 ' : ''}\`/${c.name}\` — ${c.description}`);
    const e = emb('📖 Yardım | Help', '', '');
    e.setDescription(`${bi('Tüm komutlar aşağıda listelenmiştir. 🔒 işaretli komutlar yetki gerektirir.', 'All commands are listed below. Commands marked with 🔒 require permissions.')}\n\n${lines.join('\n')}`.slice(0, 4000));
    await i.reply({ embeds: [e], flags: E });
  },

  async kurulum(i) {
    if (!i.guild.members.me.permissions.has(P.Administrator))
      return fail(i, 'Botun "Administrator" yetkisi olmalı.', 'The bot needs the "Administrator" permission.');
    await i.deferReply({ flags: E });
    await setupRoles(i.guild);
    const created = await setupChannels(i.guild);
    await i.editReply({ embeds: [emb('✅ Kurulum Tamamlandı | Setup Complete',
      `Roller hazır ve **${created}** yeni kategori/kanal oluşturuldu. Kuralları ve ticket panelini bot yazdı. Şimdi kendine **Founder** rolünü ver, ardından \`/yonetim\` ile yönetim panelini aç.`,
      `Roles are ready and **${created}** new categories/channels were created. The bot posted the rules and the ticket panel. Now give yourself the **Founder** role, then open the management panel with \`/yonetim\`.`, C.ok)] });
  },

  async otomod(i) {
    await i.deferReply({ flags: E });
    const { made, failed } = await runAutomod(i.guild);
    const list = made.length ? made.join(', ') : '—';
    await i.editReply(`✅ AutoMod hazır. Yeni kurulan kurallar: ${list}${failed.length ? `\n❌ Hata: ${failed.join(' | ')}` : ''}\n\n✅ AutoMod is ready. Newly created rules: ${list}${failed.length ? `\n❌ Error: ${failed.join(' | ')}` : ''}`);
  },

  async yonetim(i) {
    if (!isAdmin(i.member)) return fail(i, ...NOPERM);
    const cfg = cfgOf(i.guild.id);
    if (!cfg.roles.founder || !cfg.roles.admin || !cfg.channels.staffCategory) return fail(i, ...NOSETUP);
    await i.deferReply({ flags: E });
    const R = cfg.roles;
    let ch = i.guild.channels.cache.get(cfg.channels.panel);
    if (!ch) {
      ch = await i.guild.channels.create({
        name: '🛠・yonetim-paneli', type: ChannelType.GuildText, parent: cfg.channels.staffCategory,
        topic: 'Tecton Studios yönetim paneli • Sadece Admin ve üstü',
        permissionOverwrites: [
          { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
          { id: R.founder, allow: [P.ViewChannel, P.ReadMessageHistory] },
          { id: R.admin, allow: [P.ViewChannel, P.ReadMessageHistory] },
          ...(R.mod ? [{ id: R.mod, deny: [P.ViewChannel] }] : []),
          { id: i.guild.members.me.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory, P.ManageMessages] },
        ],
        reason: 'Tecton Studios management panel',
      });
      cfg.channels.panel = ch.id; cfg.panel.msgs = {}; save();
    }
    await refreshPanel(i.guild, { rebuild: !cfg.panel.msgs || !Object.keys(cfg.panel.msgs).length });
    await i.editReply(`✅ Yönetim paneli hazır: ${ch}\nSadece **Founder** ve **Admin** (ve Administrator yetkililer) bu kanalı görebilir.`);
  },

  async 'oyun-bilgi'(i) {
    await i.deferReply();
    await i.editReply(await gamesInfoPayload(i.guild));
  },

  async 'oyun-ayarla'(i) {
    if (!isStaff(i.member)) return fail(i, ...NOPERM);
    await i.deferReply({ flags: E });
    await applyGame(i, null, i.options.getString('isim'), i.options.getString('universe_id'), i.options.getString('place_id'));
  },

  async ilerleme(i) {
    if (!isTeam(i.member)) return fail(i, ...NOPERM);
    const percent = i.options.getInteger('yuzde');
    cfgOf(i.guild.id).progress = { percent, tr: i.options.getString('odak_tr'), en: i.options.getString('odak_en') };
    save(); refreshPanel(i.guild, { only: ['progress'] }).catch(() => {});
    await ok(i, `İlerleme %${percent} olarak kaydedildi. Sonraki saatlik güncellemede görünecek.`, `Progress saved as ${percent}%. It will appear in the next hourly update.`);
  },

  async 'gelistirici-notu'(i) {
    if (!isTeam(i.member)) return fail(i, ...NOPERM);
    const g = cfgOf(i.guild.id);
    const sub = i.options.getSubcommand();
    if (sub === 'ekle') {
      g.notes.push({ tr: i.options.getString('metin_tr'), en: i.options.getString('metin_en') });
      save(); refreshPanel(i.guild, { only: ['progress'] }).catch(() => {});
      return ok(i, `Not eklendi (toplam ${g.notes.length}).`, `Note added (total ${g.notes.length}).`);
    }
    if (sub === 'sil') {
      const n = i.options.getInteger('numara');
      if (n > g.notes.length) return fail(i, 'Böyle bir not yok.', 'There is no such note.');
      g.notes.splice(n - 1, 1); save(); refreshPanel(i.guild, { only: ['progress'] }).catch(() => {});
      return ok(i, 'Not silindi.', 'Note removed.');
    }
    const text = g.notes.length ? g.notes.map((x, k) => `**${k + 1}.** ${x.tr}\n↳ ${x.en}`).join('\n') : '—';
    await i.reply({ content: text.slice(0, 1900), flags: E });
  },

  async 'guncelleme-paylas'(i) {
    if (!isTeam(i.member)) return fail(i, ...NOPERM);
    await i.deferReply({ flags: E });
    const posted = await postUpdate(i.guild);
    await i.editReply(posted
      ? '✅ Güncelleme paylaşıldı.\n\n✅ Update posted.'
      : '❌ Paylaşılacak içerik yok. Önce /ilerleme, /gelistirici-notu veya /oyun-ayarla kullan.\n\n❌ Nothing to post. Use /ilerleme, /gelistirici-notu or /oyun-ayarla first.');
  },

  async duyuru(i) {
    if (!isStaff(i.member)) return fail(i, ...NOPERM);
    const ch = await sendAnnouncement(i.guild, {
      title: i.options.getString('baslik'), tr: i.options.getString('metin_tr'), en: i.options.getString('metin_en'), ping: i.options.getString('etiket'),
    });
    await ok(i, `Duyuru ${ch} kanalına gönderildi.`, `Announcement sent to ${ch}.`);
  },

  /* Ticket */
  async 'ticket-paneli'(i) {
    await i.channel.send(ticketPanel());
    await ok(i, 'Ticket paneli gönderildi.', 'Ticket panel sent.');
  },
  async 'ticket-ekle'(i) {
    if (!i.channel.topic?.startsWith('ticket:')) return fail(i, 'Bu komut sadece ticket kanallarında kullanılır.', 'This command only works in ticket channels.');
    if (!isStaff(i.member)) return fail(i, ...NOPERM);
    const u = i.options.getUser('kullanici');
    await i.channel.permissionOverwrites.edit(u.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
    await i.reply(`✅ ${u} ticketa eklendi.\n\n✅ ${u} was added to the ticket.`);
  },

  /* Moderasyon */
  async ban(i) { await done(i, ...await mod.ban(i, i.options.getUser('kullanici'), i.options.getString('sebep'))); },
  async banac(i) { await done(i, ...await mod.unban(i, i.options.getString('kullanici_id').trim())); },
  async at(i) { await done(i, ...await mod.kick(i, i.options.getMember('kullanici'), i.options.getString('sebep'))); },
  async sustur(i) { await done(i, ...await mod.timeout(i, i.options.getMember('kullanici'), i.options.getInteger('dakika'), i.options.getString('sebep'))); },
  async 'susturma-kaldir'(i) { await done(i, ...await mod.untimeout(i, i.options.getMember('kullanici'))); },
  async uyar(i) { await done(i, ...await mod.warn(i, i.options.getMember('kullanici'), i.options.getString('sebep'))); },
  async uyarilar(i) { await i.reply({ embeds: [warningsEmbed(i.guild, i.options.getUser('kullanici'))], flags: E }); },
  async 'uyarilari-temizle'(i) { await done(i, ...await mod.clearWarns(i, i.options.getUser('kullanici'))); },
  async temizle(i) {
    await i.deferReply({ flags: E });
    const n = await purgeCore(i, i.channel, i.options.getInteger('miktar'), i.options.getUser('kullanici'));
    await i.editReply(`🧹 ${n} mesaj silindi (14 günden eski mesajlar silinemez).\n\n🧹 Deleted ${n} messages (messages older than 14 days cannot be deleted).`);
  },
  async kilitle(i) { await done(i, ...await mod.lock(i, i.options.getChannel('kanal') ?? i.channel, true)); },
  async 'kilit-ac'(i) { await done(i, ...await mod.lock(i, i.options.getChannel('kanal') ?? i.channel, false)); },
  async 'yavas-mod'(i) { await done(i, ...await mod.slowmode(i, i.channel, i.options.getInteger('saniye'))); },
};

/* ═════════════════════════ YÖNETİM PANELİ ═════════════════════════
   Panel kanalındaki 5 mesaj: Rehber · Oyun · İlerleme/Duyuru · Moderasyon · Sistem
   Düğme → (gerekirse) form (modal) → işlem. Tüm customId'ler "yp:" (düğme/menü) veya "ym:" (form) ile başlar,
   bu yüzden bot yeniden başlasa bile panel çalışmaya devam eder. */
const PE = (title, desc, color = 0x5865f2) => new EmbedBuilder().setTitle(title).setDescription(desc || null).setColor(color).setFooter({ text: 'Tecton Studios • Yönetim Paneli' });
const btn = (id, label, emoji, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`yp:${id}`).setLabel(label).setEmoji(emoji).setStyle(style);
const rowOf = (...c) => new ActionRowBuilder().addComponents(...c);
const bar = (p) => '▰'.repeat(Math.round(p / 10)) + '▱'.repeat(10 - Math.round(p / 10));

const GUIDES = {
  baslangic: ['🚀 Hızlı Başlangıç', [
    '**1️⃣ Kurulum** — ⚙️ *Sistem* mesajındaki **Kurulumu Çalıştır** roller, kategoriler ve kanalları kurar. Zaten varsa dokunmaz, güvenle tekrar basabilirsin.',
    '**2️⃣ Oyunu ekle** — 🎮 *Oyun* mesajında **Oyun Ekle**. Oyun adını ve **Place ID** gir.\n› Place ID: Roblox oyun sayfası linkindeki sayı → `roblox.com/games/`**`123456789`**`/oyun-adi`\n› Universe ID\'yi bot kendisi bulur.',
    '**3️⃣ Canlı oda** — Oyun kaydedilince bot, oyunun adıyla bir kanal açar ve içindeki embed\'i otomatik günceller (30 sn / 1 dk / 2 dk / 5 dk).',
    '**4️⃣ İlerleme & notlar** — 📈 mesajından yüzdeyi ve notları gir. Bunlar `game-updates` kanalındaki periyodik paylaşımda görünür.',
    '**5️⃣ Koruma** — 🛡 **AutoMod** davet linki, spam ve toplu etiketi engeller.',
  ].join('\n\n')],
  oyun: ['🎮 Oyun Yönetimi Rehberi', [
    '**Oyun Ekle** — Oyun adı, Universe ID veya Place ID\'den en az birini gir. Kaydedince bot oyunun adıyla yeni bir kanal açar ve içindeki embed\'i otomatik günceller. En fazla ' + MAX_GAMES + ' oyun eklenebilir.',
    '**Düzenle** — Aktif oyunların listesini açar. Menüden bir oyun seç: **Bilgileri Düzenle** (ad değişirse kanal da yeniden adlandırılır), **Odayı Kur / Onar** (kanal silindiyse yeniden açar) ya da **Oyunu Kaldır** (kanalı da siler).',
    '**Güncelleme süresi** — Menüden 30 sn / 1 dk / 2 dk / 5 dk seç. Tüm oyun odaları için ortaktır.',
    '**Şimdi Güncelle** — Beklemeden tüm odalardaki embed\'leri yeniler.',
    '**Oyun Verilerini Göster** — Sadece sana özel, tüm oyunların anlık verilerini gösterir.',
  ].join('\n\n')],
  ilerleme: ['📈 İlerleme, Notlar ve Duyuru Rehberi', [
    '**İlerleme Güncelle** — Yüzde (0-100) ve ne üzerinde çalıştığını TR + EN yaz. Paylaşımda ilerleme çubuğu olarak görünür.',
    '**Not Ekle / Sil / Listele** — Notlar her paylaşımda sırayla döner. Silerken numara gir (Listele ile bak).',
    '**Güncellemeyi Şimdi Paylaş** — `game-updates` kanalına hemen gönderir.',
    '**Paylaşım Sıklığı** — Dakika gir (en az 5). **0** yazarsan otomatik paylaşım kapanır.',
    '**Duyuru Gönder** — Başlık, TR ve EN metin. Yeni satır için `\\n` yaz. Etiket alanına `everyone` veya `here` yazabilirsin, boş bırakırsan kimse etiketlenmez.',
  ].join('\n\n')],
  basvuru: ['📝 Yetkili Başvuruları Rehberi', [
    '**Akış** — Üye `staff-application` kanalındaki **Başvur** butonuna basar, formu doldurur. Başvuru Founder\'a özel `application-review` kanalına düşer.',
    '**Onay / Red** — Sadece **Founder** inceleme kanalındaki düğmelerle karar verir. Red\'de sebep sorulur (örn. *Yetersiz Chat Aktifliği*); sonuç `application-result` kanalında üyeyi etiketleyerek duyurulur.',
    '**Şartları Düzenle** — TR ve EN şartları her satıra bir madde olacak şekilde yaz. Kaydedince `staff-application` paneli otomatik yenilenir.',
    '**Aç / Kapat** — Kapalıyken yeni başvuru alınmaz, buton pasif görünür.',
    '**Kurulum** — Kanallar yoksa Sistem → **Kurulumu Çalıştır** ile oluşur.',
    '**Not** — Onaylanan kişiye rol otomatik verilmez; rolü Moderasyon → **Rol Ver / Al** ile sen verirsin.',
  ].join('\n\n')],
  moderasyon: ['🔨 Moderasyon Rehberi', [
    '**Kullanıcı alanı** — Üye ID\'si ya da @etiket yazabilirsin (ID almak için Discord\'da Geliştirici Modu\'nu aç → profile sağ tık → ID\'yi kopyala).',
    '**Ban / Banı Kaldır / At / Sustur / Uyar** — Her işlem mod-log kanalına kaydedilir. 3 uyarı = otomatik 1 saat susturma.',
    '**Mesaj Sil** — Kanal (#etiket, ID veya ad) + miktar (1-100). İstersen sadece bir kullanıcının mesajlarını siler. 14 günden eski mesajlar silinemez.',
    '**Kanal Kilitle / Aç / Yavaş Mod** — Kanalı belirt. Yavaş modda 0 = kapalı.',
    '**Rol Ver / Al** — Kullanılabilir roller: `dev` `scripter` `builder` `artist` `tester` `member` `mod`. Bot rolü verilecek rolün üstünde olmalı.',
  ].join('\n\n')],
  sistem: ['⚙️ Sistem Rehberi', [
    '**Kurulumu Çalıştır** — Eksik rol/kanal/kategorileri oluşturur. Botun *Administrator* yetkisi gerekir.',
    '**AutoMod Kur** — Davet linki, spam ve 5+ etiket kurallarını açar (Staff muaf).',
    '**Kuralları / Ticket Panelini Yeniden Gönder** — Eski mesajı silip yenisini yazar.',
    '**Veriyi Yedekle** — Ayarları gizli `bot-data` kanalına hemen yedekler (bot normalde 20 sn\'de bir yedekler).',
    '**Bot Durumu** — Gecikme, çalışma süresi, bellek ve ayar özetini gösterir.',
  ].join('\n\n')],
  sorun: ['🧯 Sorun Giderme', [
    '**"Bot bu işlemi yapamıyor"** — Sunucu Ayarları → Roller\'de bot rolünü diğer rollerin **üstüne** sürükle.',
    '**Panel mesajları kayboldu** — Sistem mesajındaki **Paneli Yenile** eksik mesajları yeniden kurar.',
    '**İstatistik odası güncellenmiyor** — *Şimdi Güncelle*\'ye bas. Hâlâ olmuyorsa Universe ID\'yi kontrol et; oyun herkese açık olmalı.',
    '**Veriler sıfırlandı** — Bot açılışta `bot-data` kanalındaki yedekten geri yükler; kanalı silme.',
  ].join('\n\n')],
};

function panelPayloads(guild) {
  const g = cfgOf(guild.id);
  const iv = g.game.statsInterval || 60;
  const mins = g.postMinutes ?? DEFAULT_POST_MIN;
  const rulesCh = g.channels.rules ? `<#${g.channels.rules}>` : '—';

  const guide = {
    embeds: [PE('🛠 Tecton Studios • Yönetim Paneli',
      [
        'Hoş geldin! Bu kanal **sadece Founder ve Admin** tarafından görülür.',
        '',
        '**Nasıl kullanılır?**',
        '① Aşağıdaki mesajlarda her işlev bir **düğme**.',
        '② Düğmeye bas → gerekiyorsa **form** açılır → doldur → gönder.',
        '③ Sonuç sadece sana görünür; moderasyon işlemleri ayrıca mod-log\'a yazılır.',
        '',
        '**Bölümler**',
        '🎮 **Oyun** — oyunu ekle, canlı istatistik odası, güncelleme süresi',
        '📝 **Başvurular** — yetkili şartları, başvuruları aç/kapat',
        '📈 **İlerleme & Duyuru** — geliştirme yüzdesi, notlar, duyuru, paylaşım sıklığı',
        '🔨 **Moderasyon** — ban, at, sustur, uyar, mesaj sil, kilitle, rol ver',
        '⚙️ **Sistem** — kurulum, AutoMod, kural/ticket paneli, yedek, bot durumu',
        '',
        '📖 Takıldığında aşağıdaki menüden bir **rehber** seç.',
      ].join('\n'))],
    components: [
      rowOf(new StringSelectMenuBuilder().setCustomId('yp:guide').setPlaceholder('📖 Rehber: bir konu seç').addOptions(
        { label: 'Hızlı Başlangıç', value: 'baslangic', emoji: '🚀', description: 'İlk kez kuruyorsan buradan başla' },
        { label: 'Oyun Yönetimi', value: 'oyun', emoji: '🎮', description: 'Oyun ekleme ve canlı istatistik odası' },
        { label: 'İlerleme, Notlar, Duyuru', value: 'ilerleme', emoji: '📈', description: 'Saatlik paylaşım ve duyurular' },
        { label: 'Yetkili Başvuruları', value: 'basvuru', emoji: '📝', description: 'Şartlar ve başvuru akışı' },
        { label: 'Moderasyon', value: 'moderasyon', emoji: '🔨', description: 'Ceza ve kanal araçları' },
        { label: 'Sistem', value: 'sistem', emoji: '⚙️', description: 'Kurulum, AutoMod, yedek' },
        { label: 'Sorun Giderme', value: 'sorun', emoji: '🧯', description: 'Sık karşılaşılan sorunlar' },
      )),
      rowOf(btn('panel_refresh', 'Paneli Yenile', '🔄')),
    ],
  };

  const gl = Object.values(g.games);
  const gameLines = gl.length
    ? gl.map((x, n) => `**${n + 1}.** ${x.name || '—'} · \`${x.universeId || '—'}\` · ${x.statsChannel && guild.channels.cache.has(x.statsChannel) ? `<#${x.statsChannel}>` : '❌ oda yok'}`).join('\n')
    : '*Henüz oyun eklenmedi.*';
  const game = {
    embeds: [PE('🎮 Oyun Yönetimi',
      [
        `**Aktif oyunlar (${gl.length}/${MAX_GAMES}):**`,
        gameLines,
        '',
        `**Oda güncelleme süresi:** ${iv >= 60 ? `${iv / 60} dk` : `${iv} sn`}`,
        '',
        '▸ **Oyun Ekle** — oyunun bilgilerini gir, bot oyunun adıyla otomatik yeni bir kanal açar',
        '▸ **Düzenle** — aktif oyunları listeler; birini seçip düzenle, odasını onar ya da kaldır',
        '▸ **Şimdi Güncelle** — tüm canlı odaları hemen yeniler',
        '▸ **Oyun Verilerini Göster** — sana özel anlık veri embed\'leri',
      ].join('\n'), 0x3498db)],
    components: [
      rowOf(btn('game_add', 'Oyun Ekle', '➕', ButtonStyle.Success), btn('game_edit', 'Düzenle', '✏️', ButtonStyle.Primary),
        btn('room_update', 'Şimdi Güncelle', '🔄'), btn('game_info', 'Oyun Verilerini Göster', '📈')),
      rowOf(new StringSelectMenuBuilder().setCustomId('yp:interval').setPlaceholder('⏱ Canlı oda güncelleme süresi').addOptions(
        { label: '30 saniye', value: '30', emoji: '⚡', default: iv === 30 },
        { label: '1 dakika', value: '60', emoji: '⏱', default: iv === 60 },
        { label: '2 dakika', value: '120', emoji: '🕑', default: iv === 120 },
        { label: '5 dakika', value: '300', emoji: '🕔', default: iv === 300 },
      )),
    ],
  };

  const p = g.progress;
  const progress = {
    embeds: [PE('📈 İlerleme, Notlar & Duyuru',
      [
        `**Geliştirme:** ${p ? `${bar(p.percent)} %${p.percent}\n↳ ${p.tr}` : '—'}`,
        `**Not sayısı:** ${g.notes.length}`,
        `**Otomatik paylaşım:** ${mins ? `her ${mins} dk` : 'kapalı'}`,
        '',
        '▸ **İlerleme Güncelle** — yüzde + ne üzerinde çalışıldığı (TR/EN)',
        '▸ **Not Ekle / Sil / Listele** — paylaşımlarda dönen geliştirici notları',
        '▸ **Güncellemeyi Şimdi Paylaş** — `game-updates` kanalına hemen gönderir',
        '▸ **Paylaşım Sıklığı** — kaç dakikada bir paylaşılacak (0 = kapalı)',
        '▸ **Duyuru Gönder** — iki dilli duyuru, isteğe bağlı etiket',
      ].join('\n'), 0x2ecc71)],
    components: [
      rowOf(btn('progress', 'İlerleme Güncelle', '📈', ButtonStyle.Primary), btn('note_add', 'Not Ekle', '📝', ButtonStyle.Success),
        btn('note_del', 'Not Sil', '🗑', ButtonStyle.Danger), btn('note_list', 'Notları Listele', '📋')),
      rowOf(btn('post_update', 'Güncellemeyi Şimdi Paylaş', '📣'), btn('post_every', 'Paylaşım Sıklığı', '⏲'), btn('announce', 'Duyuru Gönder', '📢', ButtonStyle.Primary)),
    ],
  };

  const ap = appCfg(g);
  const recs = Object.values(g.apps);
  const count = (st) => recs.filter((r) => r.status === st).length;
  const apps = {
    embeds: [PE('📝 Yetkili Başvuruları',
      [
        `**Başvuru durumu:** ${ap.open ? '🟢 açık' : '🔴 kapalı'}`,
        `**Bekleyen:** ${count('pending')} · **Onaylanan:** ${count('approved')} · **Reddedilen:** ${count('rejected')}`,
        '',
        '**Güncel şartlar (TR):**',
        clip(ap.reqTr, 600),
        '',
        '▸ **Şartları Düzenle** — TR/EN şartları değiştirir, paneli günceller',
        '▸ **Başvuruları Aç/Kapat** — kapalıyken Başvur butonu pasif olur',
        '▸ **Paneli Yeniden Gönder** — staff-application mesajını yeniler',
        '▸ **Bekleyen Başvurular** — onay bekleyenleri listeler',
        '',
        '🔐 Onay/Red işlemini sadece **Founder** inceleme kanalından yapabilir.',
      ].join('\n'), 0x9b59b6)],
    components: [rowOf(
      btn('app_req', 'Şartları Düzenle', '📝', ButtonStyle.Primary),
      btn('app_toggle', ap.open ? 'Başvuruları Kapat' : 'Başvuruları Aç', ap.open ? '🔒' : '🔓', ap.open ? ButtonStyle.Danger : ButtonStyle.Success),
      btn('app_repost', 'Paneli Yeniden Gönder', '📤'),
      btn('app_pending', 'Bekleyen Başvurular', '📋'),
    )],
  };

  const moderation = {
    embeds: [PE('🔨 Moderasyon',
      [
        'Kullanıcı alanına **ID** veya **@etiket** yazabilirsin. Tüm işlemler **mod-log**\'a kaydedilir.',
        '',
        '**Üyeler:** Ban · Banı Kaldır · At · Sustur · Susturmayı Kaldır',
        '**Uyarılar:** Uyar (3 uyarı = 1 saat susturma) · Uyarıları Gör · Uyarıları Temizle',
        '**Kanal:** Mesaj Sil · Kilitle · Kilidi Aç · Yavaş Mod',
        '**Roller:** Rol Ver / Al',
      ].join('\n'), 0xe74c3c)],
    components: [
      rowOf(btn('ban', 'Ban', '🔨', ButtonStyle.Danger), btn('unban', 'Banı Kaldır', '♻️'), btn('kick', 'At', '👢', ButtonStyle.Danger),
        btn('timeout', 'Sustur', '🔇'), btn('untimeout', 'Susturmayı Kaldır', '🔊')),
      rowOf(btn('warn', 'Uyar', '⚠️', ButtonStyle.Primary), btn('warnings', 'Uyarıları Gör', '📋'), btn('clearwarn', 'Uyarıları Temizle', '🧽'), btn('role', 'Rol Ver / Al', '🎭')),
      rowOf(btn('purge', 'Mesaj Sil', '🧹'), btn('lock', 'Kanalı Kilitle', '🔒'), btn('unlock', 'Kilidi Aç', '🔓'), btn('slowmode', 'Yavaş Mod', '🐢')),
    ],
  };

  const system = {
    embeds: [PE('⚙️ Sistem',
      [
        `**Kurallar kanalı:** ${rulesCh}`,
        `**Panel kanalı:** <#${g.channels.panel}>`,
        '',
        '▸ **Kurulumu Çalıştır** — eksik rol, kanal ve kategorileri oluşturur',
        '▸ **AutoMod Kur** — davet linki / spam / toplu etiket koruması',
        '▸ **Kuralları Gönder · Ticket Paneli Gönder** — eski mesajı silip yenisini yazar',
        '▸ **Veriyi Yedekle** — ayarları hemen `bot-data` kanalına yedekler',
        '▸ **Bot Durumu** — gecikme, bellek, çalışma süresi ve ayar özeti',
      ].join('\n'), 0x95a5a6)],
    components: [
      rowOf(btn('sys_setup', 'Kurulumu Çalıştır', '🧰', ButtonStyle.Primary), btn('sys_automod', 'AutoMod Kur', '🛡'),
        btn('sys_rules', 'Kuralları Gönder', '📜'), btn('sys_ticket', 'Ticket Paneli Gönder', '🎫'), btn('sys_backup', 'Veriyi Yedekle', '💾')),
      rowOf(btn('sys_status', 'Bot Durumu', '📊')),
    ],
  };
  return { guide, game, progress, apps, moderation, system };
}

async function refreshPanel(guild, opt = {}) {
  const g = cfgOf(guild.id);
  const ch = guild.channels.cache.get(g.channels.panel);
  if (!ch) return null;
  g.panel.msgs ??= {};
  const pl = panelPayloads(guild);
  const keys = opt.only ?? Object.keys(pl);
  let rebuild = !!opt.rebuild || Object.keys(pl).some((k) => !g.panel.msgs[k]);
  if (!rebuild) {
    for (const k of keys) {
      try { await ch.messages.edit(g.panel.msgs[k], pl[k]); } catch { rebuild = true; break; }
    }
  }
  if (rebuild) {
    await clearBotMessages(ch);
    g.panel.msgs = {};
    for (const k of Object.keys(pl)) g.panel.msgs[k] = (await ch.send(pl[k])).id;
  }
  save();
  return ch;
}

/* Form (modal) yardımcıları */
const input = (id, label, o = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label.slice(0, 45))
    .setStyle(o.long ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(o.req ?? true).setMaxLength(o.max ?? 100);
  if (o.ph) t.setPlaceholder(o.ph.slice(0, 100));
  if (o.val != null && o.val !== '') t.setValue(String(o.val).slice(0, o.max ?? 100));
  return new ActionRowBuilder().addComponents(t);
};
const modal = (id, title, ...fields) => new ModalBuilder().setCustomId(`ym:${id}`).setTitle(title.slice(0, 45)).addComponents(...fields);
const U = (o = {}) => input('user', 'Kullanıcı (ID veya @etiket)', { ph: 'Örn: 123456789012345678', ...o });
const REASON = (req = false) => input('reason', 'Sebep', { req, max: 200, ph: 'İsteğe bağlı' });
const CH = (label = 'Kanal (#etiket, ID veya ad)') => input('channel', label, { ph: '#genel veya kanal ID' });

const MODALS = {
  game_add: () => modal('game_add', '➕ Oyun Ekle',
    input('name', 'Oyun adı', { req: false, ph: 'Örn: Doner Kebab' }),
    input('universe', 'Universe ID', { req: false, ph: 'Biliyorsan gir' }),
    input('place', 'Place ID (Universe ID yoksa)', { req: false, ph: 'roblox.com/games/BU-SAYI/oyun' })),
  progress: (g) => modal('progress', '📈 İlerleme Güncelle',
    input('percent', 'Yüzde (0-100)', { val: g.progress?.percent, max: 3, ph: '45' }),
    input('tr', 'Ne üzerinde çalışıyorsunuz? (TR)', { val: g.progress?.tr, max: 200 }),
    input('en', 'Ne üzerinde çalışıyorsunuz? (EN)', { val: g.progress?.en, max: 200 })),
  note_add: () => modal('note_add', '📝 Geliştirici Notu Ekle',
    input('tr', 'Not (Türkçe)', { long: true, max: 300 }), input('en', 'Not (İngilizce)', { long: true, max: 300 })),
  note_del: () => modal('note_del', '🗑 Not Sil', input('n', 'Not numarası', { max: 4, ph: 'Notları Listele ile bak' })),
  post_every: (g) => modal('post_every', '⏲ Paylaşım Sıklığı',
    input('min', 'Kaç dakikada bir? (0 = kapalı)', { val: g.postMinutes ?? DEFAULT_POST_MIN, max: 5, ph: '60' })),
  announce: () => modal('announce', '📢 Duyuru Gönder',
    input('title', 'Başlık', { req: false, ph: '📢 Duyuru | Announcement' }),
    input('tr', 'Metin (Türkçe) — satır için \\n', { long: true, max: 1500 }),
    input('en', 'Metin (İngilizce) — satır için \\n', { long: true, max: 1500 }),
    input('ping', 'Etiket: everyone / here / boş', { req: false, max: 10 })),
  app_req: (g) => modal('app_req', '📝 Yetkili Şartları',
    input('tr', 'Şartlar (TR) — her satıra bir madde', { long: true, max: 1500, val: appCfg(g).reqTr }),
    input('en', 'Requirements (EN) — one per line', { long: true, max: 1500, val: appCfg(g).reqEn })),
  ban: () => modal('ban', '🔨 Ban', U(), REASON()),
  unban: () => modal('unban', '♻️ Banı Kaldır', input('user', 'Kullanıcı ID', { ph: 'Yasaklı kullanıcının ID\'si' })),
  kick: () => modal('kick', '👢 At', U(), REASON()),
  timeout: () => modal('timeout', '🔇 Sustur', U(), input('min', 'Süre (dakika, 1-40320)', { max: 5, ph: '60' }), REASON()),
  untimeout: () => modal('untimeout', '🔊 Susturmayı Kaldır', U()),
  warn: () => modal('warn', '⚠️ Uyar', U(), REASON(true)),
  warnings: () => modal('warnings', '📋 Uyarıları Gör', U()),
  clearwarn: () => modal('clearwarn', '🧽 Uyarıları Temizle', U()),
  purge: () => modal('purge', '🧹 Mesaj Sil', CH(), input('amount', 'Miktar (1-100)', { max: 3, ph: '50' }),
    input('user', 'Sadece bu kullanıcı (opsiyonel)', { req: false, ph: 'ID veya @etiket' })),
  lock: () => modal('lock', '🔒 Kanalı Kilitle', CH()),
  unlock: () => modal('unlock', '🔓 Kilidi Aç', CH()),
  slowmode: () => modal('slowmode', '🐢 Yavaş Mod', CH(), input('sec', 'Saniye (0 = kapalı)', { max: 5, ph: '10' })),
  role: () => modal('role', '🎭 Rol Ver / Al', U(), input('role', 'Rol', { max: 10, ph: 'dev scripter builder artist tester member mod' }),
    input('act', 'İşlem: ver / al', { max: 3, ph: 'ver' })),
};

const SUBMIT = {
  async game_add(i, f) { await i.deferReply({ flags: E }); await applyGame(i, null, f('name'), f('universe'), f('place')); },
  async game_edit(i, f, g, gid) { await i.deferReply({ flags: E }); await applyGame(i, gid, f('name'), f('universe'), f('place')); },
  async progress(i, f, g) {
    const p = num(f('percent'));
    need(Number.isFinite(p) && p >= 0 && p <= 100, 'Yüzde 0 ile 100 arasında bir sayı olmalı.');
    g.progress = { percent: p, tr: f('tr'), en: f('en') }; save();
    refreshPanel(i.guild, { only: ['progress'] }).catch(() => {});
    await ok(i, `İlerleme %${p} olarak kaydedildi.`);
  },
  async note_add(i, f, g) {
    g.notes.push({ tr: f('tr'), en: f('en') }); save();
    refreshPanel(i.guild, { only: ['progress'] }).catch(() => {});
    await ok(i, `Not eklendi (toplam ${g.notes.length}).`);
  },
  async note_del(i, f, g) {
    const n = num(f('n'));
    need(n >= 1 && n <= g.notes.length, 'Böyle bir not yok. Numarayı "Notları Listele" ile kontrol et.');
    g.notes.splice(n - 1, 1); save();
    refreshPanel(i.guild, { only: ['progress'] }).catch(() => {});
    await ok(i, 'Not silindi.');
  },
  async post_every(i, f, g) {
    const m = num(f('min'));
    need(m === 0 || (m >= 5 && m <= 1440), 'Süre 0 (kapalı) veya 5 ile 1440 dakika arasında olmalı.');
    g.postMinutes = m; save();
    refreshPanel(i.guild, { only: ['progress'] }).catch(() => {});
    await ok(i, m ? `Otomatik paylaşım artık **${m} dakikada** bir yapılacak.` : 'Otomatik paylaşım **kapatıldı**.');
  },
  async announce(i, f) {
    const ping = f('ping').toLowerCase().replace('@', '');
    await i.deferReply({ flags: E });
    const ch = await sendAnnouncement(i.guild, { title: f('title'), tr: f('tr'), en: f('en'), ping });
    await i.editReply(`✅ Duyuru ${ch} kanalına gönderildi.`);
  },
  async app_req(i, f, g) {
    const a = appCfg(g);
    a.reqTr = f('tr'); a.reqEn = f('en'); save();
    await i.deferReply({ flags: E });
    await postAppPanel(i.guild);
    refreshPanel(i.guild, { only: ['apps'] }).catch(() => {});
    await i.editReply('✅ Şartlar kaydedildi ve staff-application paneli güncellendi.');
  },
  async ban(i, f) { await done(i, ...await mod.ban(i, await pickUser(i, f('user')), f('reason')), true); },
  async unban(i, f) { const id = idOf(f('user')); need(id, 'Geçerli bir kullanıcı ID\'si gir.'); await done(i, ...await mod.unban(i, id), true); },
  async kick(i, f) { await done(i, ...await mod.kick(i, await pickMember(i, f('user')), f('reason')), true); },
  async timeout(i, f) { await done(i, ...await mod.timeout(i, await pickMember(i, f('user')), num(f('min')), f('reason')), true); },
  async untimeout(i, f) { await done(i, ...await mod.untimeout(i, await pickMember(i, f('user'))), true); },
  async warn(i, f) { await done(i, ...await mod.warn(i, await pickMember(i, f('user')), f('reason')), true); },
  async warnings(i, f) { await i.reply({ embeds: [warningsEmbed(i.guild, await pickUser(i, f('user')))], flags: E }); },
  async clearwarn(i, f) { await done(i, ...await mod.clearWarns(i, await pickUser(i, f('user'))), true); },
  async purge(i, f, g) {
    const ch = pickChannel(i, f('channel'));
    need(ch.id !== g.channels.panel, 'Panel kanalındaki mesajlar silinemez.');
    const user = f('user') ? await pickUser(i, f('user')) : null;
    await i.deferReply({ flags: E });
    const n = await purgeCore(i, ch, num(f('amount')), user);
    await i.editReply(`🧹 ${ch} kanalında ${n} mesaj silindi (14 günden eski mesajlar silinemez).`);
  },
  async lock(i, f) { await done(i, ...await mod.lock(i, pickChannel(i, f('channel')), true), true); },
  async unlock(i, f) { await done(i, ...await mod.lock(i, pickChannel(i, f('channel')), false), true); },
  async slowmode(i, f) { await done(i, ...await mod.slowmode(i, pickChannel(i, f('channel')), num(f('sec'))), true); },
  async role(i, f) {
    const act = f('act').toLowerCase();
    need(['ver', 'al'].includes(act), 'İşlem alanına "ver" veya "al" yaz.');
    await done(i, ...await mod.role(i, await pickMember(i, f('user')), f('role').toLowerCase(), act === 'ver'), true);
  },
};

const gameDetail = (guild, gm) => PE(`🎮 ${gm.name || 'Oyun'}`,
  [
    `**Universe ID:** ${gm.universeId ? `\`${gm.universeId}\`` : '—'}`,
    `**Canlı istatistik odası:** ${gm.statsChannel && guild.channels.cache.has(gm.statsChannel) ? `<#${gm.statsChannel}>` : '❌ kurulmadı'}`,
    '',
    '▸ **Bilgileri Düzenle** — ad / Universe ID / Place ID değiştirir',
    '▸ **Odayı Kur / Onar** — kanalı yeniden kurar',
    '▸ **Oyunu Kaldır** — oyunu listeden ve kanalını siler',
  ].join('\n'), 0x3498db);

async function gamesInfoPayload(guild) {
  const g = cfgOf(guild.id);
  const gl = gamesOf(g);
  need(gl.length, 'Henüz eklenmiş oyun yok.', 'No games have been added yet.');
  const res = (await Promise.all(gl.map(async (gm) => ({ gm, gi: await fetchGameInfo(gm.universeId).catch(() => null) })))).filter((x) => x.gi);
  need(res.length, 'Oyun verisi alınamadı. Oyunlar herkese açık olmayabilir.', 'Could not fetch game data. The games may not be public.');
  const embeds = []; const links = [];
  for (const { gm, gi } of res) {
    const p = statsEmbed(gm, gi, { peak: liveState(liveKey(guild, gm)).peak });
    embeds.push(...p.embeds);
    for (const b of p.components[0]?.components ?? []) {
      if (res.length > 1) b.setLabel(`Oyna: ${gm.name || gi.info.name}`.slice(0, 80));
      links.push(b);
    }
  }
  return { embeds, components: links.length ? [new ActionRowBuilder().addComponents(...links.slice(0, 5))] : [] };
}

const fmtUp = (s) => { const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60); return `${d}g ${h}s ${m}dk`; };

const BUTTONS = {
  async panel_refresh(i) {
    await i.deferReply({ flags: E });
    await refreshPanel(i.guild);
    await i.editReply('✅ Panel yenilendi.');
  },
  async game_edit(i, g) {
    const gl = gamesOf(g);
    need(gl.length, 'Henüz eklenmiş oyun yok. Önce **Oyun Ekle** düğmesini kullan.');
    const list = gl.map((x, n) => `**${n + 1}.** ${x.name || '—'} · \`${x.universeId || '—'}\` · ${x.statsChannel && i.guild.channels.cache.has(x.statsChannel) ? `<#${x.statsChannel}>` : '❌ oda yok'}`).join('\n');
    await i.reply({
      flags: E,
      embeds: [PE('✏️ Aktif Oyunlar', `${list}\n\nDüzenlemek istediğin oyunu aşağıdaki menüden seç.`, 0x3498db)],
      components: [rowOf(new StringSelectMenuBuilder().setCustomId('yp:game_pick').setPlaceholder('Bir oyun seç').addOptions(
        gl.map((x) => ({ label: (x.name || x.universeId || 'Oyun').slice(0, 100), value: x.id, description: `Universe ID: ${x.universeId || '—'}`.slice(0, 100), emoji: '🎮' })),
      ))],
    });
  },
  async game_do_edit(i, g, id) {
    const gm = g.games[id];
    need(gm, 'Bu oyun artık listede yok.');
    await i.showModal(modal(`game_edit:${id}`, '✏️ Oyunu Düzenle',
      input('name', 'Oyun adı', { req: false, val: gm.name, ph: 'Oyun adı' }),
      input('universe', 'Universe ID', { req: false, val: gm.universeId, ph: 'Universe ID' }),
      input('place', 'Place ID (Universe ID yerine)', { req: false, ph: 'Doldurursan Universe ID bundan bulunur' })));
  },
  async game_do_room(i, g, id) {
    const gm = g.games[id];
    need(gm, 'Bu oyun artık listede yok.');
    await i.deferReply({ flags: E });
    const ch = await ensureStatsRoom(i.guild, gm);
    refreshPanel(i.guild, { only: ['game'] }).catch(() => {});
    await i.editReply(`✅ İstatistik odası hazır: ${ch}`);
  },
  async game_do_del(i, g, id) {
    const gm = g.games[id];
    need(gm, 'Bu oyun artık listede yok.');
    await i.reply({
      flags: E,
      content: `⚠️ **${gm.name || gm.universeId}** oyunu listeden kaldırılacak${gm.statsChannel ? ` ve <#${gm.statsChannel}> kanalı silinecek` : ''}. Emin misin?`,
      components: [rowOf(btn(`game_do_del_ok:${id}`, 'Evet, kaldır', '🗑', ButtonStyle.Danger))],
    });
  },
  async game_do_del_ok(i, g, id) {
    const gm = g.games[id];
    need(gm, 'Bu oyun zaten kaldırılmış.');
    if (gm.statsChannel) await i.guild.channels.cache.get(gm.statsChannel)?.delete('Management panel').catch(() => {});
    delete g.games[id];
    live.delete(liveKey(i.guild, gm));
    save();
    refreshPanel(i.guild, { only: ['game'] }).catch(() => {});
    await i.update({ content: `✅ **${gm.name || gm.universeId}** kaldırıldı.`, embeds: [], components: [] });
  },
  async room_update(i, g) {
    const rooms = gamesOf(g).filter((x) => x.statsChannel);
    need(rooms.length, 'Henüz canlı istatistik odası yok. Önce **Oyun Ekle** ile bir oyun ekle.');
    await i.deferReply({ flags: E });
    for (const gm of rooms) await updateLive(i.guild, gm, true).catch((e) => console.error('live:', e.message));
    await i.editReply(`✅ ${rooms.length} oda güncellendi.`);
  },
  async game_info(i) {
    await i.deferReply({ flags: E });
    await i.editReply(await gamesInfoPayload(i.guild));
  },
  async note_list(i, g) {
    const text = g.notes.length ? g.notes.map((x, k) => `**${k + 1}.** ${x.tr}\n↳ ${x.en}`).join('\n\n') : 'Henüz not yok.';
    await i.reply({ embeds: [PE('📋 Geliştirici Notları', text.slice(0, 4000), 0x2ecc71)], flags: E });
  },
  async post_update(i) {
    await i.deferReply({ flags: E });
    const posted = await postUpdate(i.guild);
    await i.editReply(posted ? '✅ Güncelleme paylaşıldı.' : '❌ Paylaşılacak içerik yok. Önce oyun ekle, ilerleme gir veya not ekle.');
  },
  async app_toggle(i, g) {
    const a = appCfg(g); a.open = !a.open; save();
    await i.deferReply({ flags: E });
    await postAppPanel(i.guild);
    refreshPanel(i.guild, { only: ['apps'] }).catch(() => {});
    await i.editReply(a.open ? '🟢 Başvurular **açıldı**.' : '🔴 Başvurular **kapatıldı**.');
  },
  async app_repost(i) {
    await i.deferReply({ flags: E });
    const ch = await postAppPanel(i.guild);
    await i.editReply(`✅ Başvuru paneli ${ch} kanalına yeniden gönderildi.`);
  },
  async app_pending(i, g) {
    const rev = g.channels.appReview;
    const list = Object.entries(g.apps).filter(([, r]) => r.status === 'pending')
      .map(([uid, r]) => `• <@${uid}> — <t:${Math.floor(r.at / 1000)}:R> — [incele](https://discord.com/channels/${i.guild.id}/${rev}/${r.msg})`);
    await i.reply({ embeds: [PE('📋 Bekleyen Başvurular', list.join('\n').slice(0, 4000) || 'Bekleyen başvuru yok. 🎉', 0x9b59b6)], flags: E });
  },
  async sys_setup(i) {
    need(i.guild.members.me.permissions.has(P.Administrator), 'Botun "Administrator" yetkisi olmalı.');
    await i.deferReply({ flags: E });
    await setupRoles(i.guild);
    const created = await setupChannels(i.guild);
    await i.editReply(`✅ Kurulum tamamlandı. **${created}** yeni kategori/kanal oluşturuldu.`);
  },
  async sys_automod(i) {
    await i.deferReply({ flags: E });
    const { made, failed } = await runAutomod(i.guild);
    await i.editReply(`✅ AutoMod hazır. Yeni kurulan kurallar: ${made.length ? made.join(', ') : '— (hepsi zaten vardı)'}${failed.length ? `\n❌ Hata: ${failed.join(' | ')}` : ''}`);
  },
  async sys_rules(i, g) {
    const ch = i.guild.channels.cache.get(g.channels.rules);
    need(ch, ...NOSETUP);
    await i.deferReply({ flags: E });
    await clearBotMessages(ch);
    await ch.send({ embeds: [rulesEmbed()] });
    await i.editReply(`✅ Kurallar ${ch} kanalına yeniden gönderildi.`);
  },
  async sys_ticket(i, g) {
    const ch = i.guild.channels.cache.get(g.channels.ticketPanel);
    need(ch, ...NOSETUP);
    await i.deferReply({ flags: E });
    await clearBotMessages(ch);
    await ch.send(ticketPanel());
    await i.editReply(`✅ Ticket paneli ${ch} kanalına yeniden gönderildi.`);
  },
  async sys_backup(i) {
    await i.deferReply({ flags: E });
    lastPushed.clear();
    await syncRemote();
    await i.editReply(dataChannel(i.guild) ? '✅ Ayarlar `bot-data` kanalına yedeklendi.' : '❌ `bot-data` kanalı bulunamadı. Önce kurulumu çalıştır.');
  },
  async sys_status(i, g) {
    const mins = g.postMinutes ?? DEFAULT_POST_MIN;
    const e = PE('📊 Bot Durumu', '', 0x95a5a6).addFields(
      { name: '🏓 Gecikme', value: `${Math.round(client.ws.ping)} ms`, inline: true },
      { name: '⏱ Çalışma süresi', value: fmtUp(process.uptime()), inline: true },
      { name: '💾 Bellek', value: `${(process.memoryUsage().heapUsed / 1048576).toFixed(1)} MB`, inline: true },
      { name: '🌐 Sunucu / Üye', value: `${client.guilds.cache.size} / ${i.guild.memberCount}`, inline: true },
      { name: '🔧 Sürümler', value: `Node ${process.versions.node} · discord.js ${require('discord.js').version}`, inline: true },
      { name: '💽 Yedek kanalı', value: dataChannel(i.guild) ? '✅ var' : '❌ yok', inline: true },
      { name: '📊 Canlı odalar', value: gamesOf(g).length ? `${gamesOf(g).length} oyun · ${g.game.statsInterval || 60} sn` : 'kurulmadı', inline: true },
      { name: '⏲ Otomatik paylaşım', value: mins ? `her ${mins} dk` : 'kapalı', inline: true },
      { name: '📝 Notlar', value: String(g.notes.length), inline: true },
    );
    await i.reply({ embeds: [e], flags: E });
  },
};

const SELECTS = {
  async game_pick(i, g, v) {
    const gm = g.games[v];
    need(gm, 'Bu oyun artık listede yok.');
    await i.update({
      embeds: [gameDetail(i.guild, gm)],
      components: [rowOf(
        btn(`game_do_edit:${v}`, 'Bilgileri Düzenle', '✏️', ButtonStyle.Primary),
        btn(`game_do_room:${v}`, 'Odayı Kur / Onar', '📊'),
        btn(`game_do_del:${v}`, 'Oyunu Kaldır', '🗑', ButtonStyle.Danger),
      )],
    });
  },
  async guide(i, g, v) {
    const [title, body] = GUIDES[v] ?? GUIDES.baslangic;
    await i.reply({ embeds: [PE(title, body)], flags: E });
  },
  async interval(i, g, v) {
    const s = Number(v);
    need([30, 60, 120, 300].includes(s), 'Geçersiz süre.');
    await i.deferReply({ flags: E });
    g.game.statsInterval = s; save();
    refreshPanel(i.guild, { only: ['game'] }).catch(() => {});
    await i.editReply(`✅ Canlı oda artık her **${s >= 60 ? `${s / 60} dk` : `${s} sn`}**'de bir güncellenecek.`);
  },
};

async function panelRouter(i) {
  const g = cfgOf(i.guild.id);
  const [, action, arg] = i.customId.split(':');
  const stale = () => { refreshPanel(i.guild).catch(() => {}); return fail(i, 'Bu düğme panelin eski bir sürümüne ait. Panel şimdi yenileniyor, birkaç saniye sonra yeni düğmeyle tekrar dene.'); };
  if (i.isModalSubmit()) return (SUBMIT[action] || stale)(i, (k) => i.fields.getTextInputValue(k).trim(), g, arg);
  if (i.isStringSelectMenu()) return (SELECTS[action] || stale)(i, g, i.values[0]);
  if (i.isButton()) {
    if (MODALS[action]) return i.showModal(MODALS[action](g));
    return (BUTTONS[action] || stale)(i, g, arg);
  }
}

/* ═════════════════════════ YETKİLİ BAŞVURU SİSTEMİ ═════════════════════════
   Akış: staff-application paneli → "Başvur" → form → Founder'a özel inceleme kanalı (Onayla / Reddet)
         → application-result kanalına sonuç mesajı. customId'ler "app_" ile başlar (restart'tan sonra da çalışır). */
const APP_DEFAULT = {
  tr: [
    '• En az **14 yaşında** olmalısın.',
    '• Sunucuda **en az 2 haftadır** aktif olmalı ve düzenli sohbet etmelisin.',
    '• Son 30 günde **uyarı veya ceza** almamış olmalısın.',
    '• Sunucu ve Roblox kurallarını iyi bilmeli, **sakin ve adil** davranmalısın.',
    '• Günde en az **1-2 saat** aktif olabilmelisin.',
    '• Türkçe veya İngilizce **iyi iletişim** kurabilmelisin.',
    '• Ekip çalışmasına yatkın olmalı, **gizliliğe saygı** göstermelisin.',
  ].join('\n'),
  en: [
    '• You must be at least **14 years old**.',
    '• You must have been **active for at least 2 weeks** and chat regularly.',
    '• You must have **no warnings or punishments** in the last 30 days.',
    '• You must know the server and Roblox rules and stay **calm and fair**.',
    '• You must be able to be active **1-2 hours per day**.',
    '• You must communicate **well** in Turkish or English.',
    '• You must be a team player and **respect confidentiality**.',
  ].join('\n'),
};
const appCfg = (g) => {
  g.app ??= {}; g.apps ??= {};
  g.app.reqTr ??= APP_DEFAULT.tr; g.app.reqEn ??= APP_DEFAULT.en; g.app.open ??= true;
  return g.app;
};
const isFounder = (m) => m.permissions.has(P.Administrator) || hasRole(m, ['founder']);
const clip = (s, n = 1000) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

function appPanelPayload(guild) {
  const a = appCfg(cfgOf(guild.id));
  const e = new EmbedBuilder()
    .setTitle('📝 Yetkili Başvurusu | Staff Application')
    .setColor(a.open ? C.info : C.err)
    .setDescription([
      '🇹🇷 **Türkçe**',
      'Tecton Studios ekibine katılmak ister misin? Aşağıdaki şartları oku, uygunsan **Başvur** butonuna basıp formu doldur. Başvurun yetkililer tarafından incelenir ve sonuç **application-result** kanalında duyurulur.',
      '',
      '**📋 Yetkili Şartları**',
      a.reqTr,
      a.open ? '' : '\n🔒 **Başvurular şu an kapalı.**',
      '',
      '━━━━━━━━━━━━━━━━━━━━',
      '',
      '🇬🇧 **English**',
      'Want to join the Tecton Studios team? Read the requirements below and, if you qualify, press **Apply** and fill in the form. Your application will be reviewed by the staff and the result will be announced in **application-result**.',
      '',
      '**📋 Staff Requirements**',
      a.reqEn,
      a.open ? '' : '\n🔒 **Applications are currently closed.**',
    ].join('\n'))
    .setFooter({ text: 'Tecton Studios' });
  return { embeds: [e], components: [rowOf(
    new ButtonBuilder().setCustomId('app_apply').setLabel('Başvur / Apply').setEmoji('📝').setStyle(ButtonStyle.Success).setDisabled(!a.open),
  )] };
}

async function postAppPanel(guild) {
  const g = cfgOf(guild.id);
  const ch = guild.channels.cache.get(g.channels.appPanel);
  need(ch, ...NOSETUP);
  await clearBotMessages(ch);
  await ch.send(appPanelPayload(guild));
  return ch;
}

const STATUS = {
  pending: ['⏳ Beklemede', C.warn],
  approved: ['✅ Onaylandı', C.ok],
  rejected: ['❌ Reddedildi', C.err],
};
async function appReviewEmbed(guild, uid, rec) {
  const user = await client.users.fetch(uid).catch(() => null);
  const member = await guild.members.fetch(uid).catch(() => null);
  const [label, color] = STATUS[rec.status];
  const e = new EmbedBuilder().setTitle('📝 Yetkili Başvurusu').setColor(color).setTimestamp(rec.at)
    .setDescription(`**Başvuran:** <@${uid}> (${rec.tag})\n**Durum:** ${label}`)
    .addFields(
      { name: '🎂 Yaş | Age', value: clip(rec.ans.age), inline: true },
      { name: '🎮 Roblox', value: clip(rec.ans.roblox), inline: true },
      { name: '⏰ Günlük aktiflik | Daily activity', value: clip(rec.ans.active), inline: true },
      { name: '🧰 Tecrübe | Experience', value: clip(rec.ans.exp) },
      { name: '💬 Neden yetkili? | Why staff?', value: clip(rec.ans.why) },
    )
    .setFooter({ text: `ID: ${uid}` });
  if (user) e.setThumbnail(user.displayAvatarURL());
  if (member?.joinedTimestamp) e.addFields({ name: '📅 Sunucuya katılım', value: `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>`, inline: true });
  if (user) e.addFields({ name: '🗓 Hesap yaşı', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>`, inline: true });
  if (rec.status !== 'pending') {
    e.addFields({ name: 'İnceleyen', value: `<@${rec.by}>`, inline: true });
    if (rec.status === 'rejected') e.addFields({ name: 'Red sebebi', value: clip(rec.reason) });
  }
  return e;
}

async function appApply(i) {
  const g = cfgOf(i.guild.id); const a = appCfg(g);
  need(g.channels.appReview && g.channels.appResult, ...NOSETUP);
  need(a.open, 'Başvurular şu an kapalı.', 'Applications are currently closed.');
  need(!isStaff(i.member), 'Zaten yetkili ekibin bir parçasısın.', 'You are already part of the staff team.');
  const ex = g.apps[i.user.id];
  need(!(ex && ex.status === 'pending'), 'Zaten inceleme bekleyen bir başvurun var.', 'You already have a pending application.');
  await i.showModal(new ModalBuilder().setCustomId('app_form').setTitle('📝 Yetkili Başvurusu / Staff Application').addComponents(
    input('age', 'Yaş / Age', { max: 3, ph: '16' }),
    input('roblox', 'Roblox kullanıcı adı / Username', { max: 40 }),
    input('exp', 'Tecrübelerin / Your experience', { long: true, max: 600, ph: 'Daha önce yetkili oldun mu? / Have you been staff before?' }),
    input('why', 'Neden yetkili olmak istiyorsun? / Why?', { long: true, max: 800 }),
    input('active', 'Günlük aktif süren / Daily activity', { max: 60, ph: 'Örn: 2 saat / 2 hours' }),
  ));
}

async function appSubmit(i) {
  const g = cfgOf(i.guild.id); const a = appCfg(g);
  need(a.open, 'Başvurular şu an kapalı.', 'Applications are currently closed.');
  const ex = g.apps[i.user.id];
  need(!(ex && ex.status === 'pending'), 'Zaten inceleme bekleyen bir başvurun var.', 'You already have a pending application.');
  const ch = i.guild.channels.cache.get(g.channels.appReview);
  need(ch, ...NOSETUP);
  const f = (k) => i.fields.getTextInputValue(k).trim();
  const rec = { status: 'pending', at: Date.now(), tag: i.user.username, ans: { age: f('age'), roblox: f('roblox'), exp: f('exp'), why: f('why'), active: f('active') } };
  const founder = g.roles.founder ? `<@&${g.roles.founder}>` : '';
  const msg = await ch.send({
    content: `${founder} Yeni yetkili başvurusu / New staff application`,
    embeds: [await appReviewEmbed(i.guild, i.user.id, rec)],
    components: [rowOf(
      new ButtonBuilder().setCustomId(`app_ok:${i.user.id}`).setLabel('Onayla').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`app_no:${i.user.id}`).setLabel('Reddet').setEmoji('❌').setStyle(ButtonStyle.Danger),
    )],
  });
  rec.msg = msg.id; g.apps[i.user.id] = rec; save();
  refreshPanel(i.guild, { only: ['apps'] }).catch(() => {});
  await ok(i, 'Başvurun alındı! İncelendikten sonra sonuç **application-result** kanalında duyurulacak.', 'Your application has been submitted! The result will be announced in **application-result** once reviewed.');
}

async function appFinalize(i, uid, approved, rTr, rEn) {
  const g = cfgOf(i.guild.id);
  const rec = g.apps[uid];
  need(rec && rec.status === 'pending', 'Bu başvuru zaten sonuçlandırılmış.');
  const resCh = i.guild.channels.cache.get(g.channels.appResult);
  need(resCh, ...NOSETUP);
  rec.status = approved ? 'approved' : 'rejected'; rec.by = i.user.id; rec.reason = rTr || ''; rec.doneAt = Date.now(); save();

  const tr = approved
    ? `<@${uid}> yetkili başvurusu incelenmiş ve **onaylanmıştır**. 🎉`
    : `<@${uid}> yetkili başvurusu incelenmiş ve **${rTr}** sebebiyle **reddedilmiştir**.`;
  const en = approved
    ? `<@${uid}>'s staff application has been reviewed and **approved**. 🎉`
    : `<@${uid}>'s staff application has been reviewed and **rejected** due to **${rEn || rTr}**.`;
  await resCh.send({ content: `${tr}\n\n${en}`, allowedMentions: { users: [uid] } });

  const rev = i.guild.channels.cache.get(g.channels.appReview);
  await rev?.messages.edit(rec.msg, { content: '', embeds: [await appReviewEmbed(i.guild, uid, rec)], components: [] }).catch(() => {});
  refreshPanel(i.guild, { only: ['apps'] }).catch(() => {});
}

async function appRouter(i) {
  const [action, uid] = i.customId.split(':');
  const g = cfgOf(i.guild.id);
  if (i.isButton()) {
    if (action === 'app_apply') return appApply(i);
    need(isFounder(i.member), ...NOPERM);
    const rec = g.apps[uid];
    need(rec && rec.status === 'pending', 'Bu başvuru zaten sonuçlandırılmış.');
    if (action === 'app_ok') {
      await i.deferReply({ flags: E });
      await appFinalize(i, uid, true);
      return i.editReply('✅ Başvuru onaylandı ve sonuç duyuruldu.');
    }
    if (action === 'app_no') {
      return i.showModal(new ModalBuilder().setCustomId(`app_rej:${uid}`).setTitle('❌ Başvuruyu Reddet').addComponents(
        input('tr', 'Red sebebi (Türkçe)', { max: 150, ph: 'Örn: Yetersiz Chat Aktifliği' }),
        input('en', 'Red sebebi (İngilizce) — boşsa aynısı', { req: false, max: 150, ph: 'e.g. Insufficient Chat Activity' }),
      ));
    }
  }
  if (i.isModalSubmit()) {
    if (action === 'app_form') return appSubmit(i);
    if (action === 'app_rej') {
      need(isFounder(i.member), ...NOPERM);
      await i.deferReply({ flags: E });
      await appFinalize(i, uid, false, i.fields.getTextInputValue('tr').trim(), i.fields.getTextInputValue('en').trim());
      return i.editReply('✅ Başvuru reddedildi ve sonuç duyuruldu.');
    }
  }
}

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
    await refreshPanel(g).catch((e) => console.error('panel refresh:', e.message));
  }
  save();
  setInterval(() => tick().catch((e) => console.error('tick:', e.message)), 60000);
  tick().catch(() => {});
  setInterval(() => liveTick().catch((e) => console.error('liveTick:', e.message)), 5000);
});
client.on(Events.GuildCreate, registerGuild);

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (!i.guild) return;
    if (i.isChatInputCommand()) return await handlers[i.commandName]?.(i);
    const cid = i.customId ?? '';
    if (cid.startsWith('app_')) return await appRouter(i);
    if (cid.startsWith('yp:') || cid.startsWith('ym:')) {
      if (!isAdmin(i.member)) return await fail(i, ...NOPERM);
      return await panelRouter(i);
    }
    if (i.isStringSelectMenu() && cid === 'ticket_type') return await openTicket(i);
    if (i.isButton() && cid === 'ticket_close') return await closeTicket(i);
  } catch (e) {
    if (e instanceof UErr) return fail(i, e.tr, e.en).catch(() => {});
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
