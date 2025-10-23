import 'dotenv/config';
import {
  Client, GatewayIntentBits, Partials, Events,
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits
} from 'discord.js';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { keepAlive } from '../webserver.js';

/* ===============================
   DB vorbereiten (Pfad + Schreibrecht)
   =============================== */
const DB_PATH = process.env.DB_PATH || './data/lager.db';
const ABS = path.resolve(DB_PATH);
const DIR = path.dirname(ABS);

// Sichtbares Startup-Log – hilft bei Pfadproblemen
console.log('📁 DB_PATH:', DB_PATH);
console.log('📁 Absoluter Pfad:', ABS);

fs.mkdirSync(DIR, { recursive: true });
try {
  const t = path.join(DIR, '.wtest');
  fs.writeFileSync(t, 'ok');
  fs.unlinkSync(t);
} catch (e) {
  console.error(`❌ Kein Schreibrecht im DB-Ordner: ${DIR}\nGrund: ${e.message}`);
  process.exit(1);
}

const db = new Database(ABS, { fileMustExist: false });
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 3000');

/* Tabellen (Items + Logs; Geld wird aus Logs berechnet) */
db.prepare(`
  CREATE TABLE IF NOT EXISTS items(
    name TEXT PRIMARY KEY,     -- intern lowercase
    qty  INTEGER NOT NULL DEFAULT 0
  )
`).run();

db.prepare(`
  CREATE TABLE IF NOT EXISTS logs(
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    ts      TEXT NOT NULL,
    user_id TEXT NOT NULL,
    action  TEXT NOT NULL,     -- 'einlagerung'|'auslagerung'|'money_plus'|'money_minus'
    name    TEXT NOT NULL,     -- item-key (lowercase) ODER 'gruengeld'|'schwarzgeld'
    qty     INTEGER NOT NULL,  -- Menge/Betrag dieser Buchung
    reason  TEXT NOT NULL
  )
`).run();

/* Utils */
const nowIso = () => new Date().toISOString().split('.')[0] + 'Z';
const fmt = (n) => new Intl.NumberFormat('de-DE').format(n);
const norm = (s) => String(s ?? '').trim().toLowerCase();

const MAX_AMOUNT = 1000000000; // Sanity-Limit 1 Mrd. gegen Zahlendreher

/* ===============================
   GELD – Salden nur aus Logs
   =============================== */
function sumLog(kind) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(
      CASE WHEN action='money_plus'  THEN qty
           WHEN action='money_minus' THEN -qty
           ELSE 0 END
    ),0) AS bal
    FROM logs
    WHERE name = ?
  `).get(kind);
  return Number(row?.bal ?? 0);
}
function getBalancesFromLogs() {
  return { gruengeld: sumLog('gruengeld'), schwarzgeld: sumLog('schwarzgeld') };
}

/* ===============================
   BUCHUNGEN
   =============================== */
function adjustItem(displayName, qty, plus, userId, reason) {
  const key = norm(displayName);
  const r = db.prepare('SELECT qty FROM items WHERE name=?').get(key);
  const cur = r ? r.qty : 0;

  const used = plus ? qty : Math.min(qty, cur);   // nie unter 0
  const after = plus ? cur + used : cur - used;

  if (r) db.prepare('UPDATE items SET qty=? WHERE name=?').run(after, key);
  else   db.prepare('INSERT INTO items(name,qty) VALUES(?,?)').run(key, after);

  db.prepare('INSERT INTO logs(ts,user_id,action,name,qty,reason) VALUES(?,?,?,?,?,?)')
    .run(nowIso(), userId, plus ? 'einlagerung' : 'auslagerung', key, used, reason);

  return { before: cur, used, after };
}

function parseHumanInt(input) {
  // Akzeptiert "1.000.000", "1 000 000", "1,000,000", "1.000.000 $", "-5 000"
  return parseInt(String(input).replace(/[^\d-]/g, ''), 10);
}

function adjustMoney(kindRaw, amountRaw, plus, userId, reason) {
  const kind = (kindRaw === 'schwarzgeld') ? 'schwarzgeld' : 'gruengeld';
  let amount = parseHumanInt(amountRaw);
  if (!Number.isFinite(amount)) amount = 0;
  if (plus) amount = Math.abs(amount); // Einzahlungen immer positiv

  if (!Number.isInteger(amount) || amount <= 0) throw new Error('Ungültiger Betrag.');
  if (amount > MAX_AMOUNT) throw new Error(`Betrag zu groß (>${fmt(MAX_AMOUNT)}).`);

  const before = sumLog(kind);
  if (!plus && before < amount) throw new Error(`Zu wenig Guthaben (${fmt(before)} $).`);

  const after = before + (plus ? amount : -amount);

  db.prepare('INSERT INTO logs(ts,user_id,action,name,qty,reason) VALUES(?,?,?,?,?,?)')
    .run(nowIso(), userId, plus ? 'money_plus' : 'money_minus', kind, amount, reason);

  return { before, used: amount, after };
}

/* ===============================
   EMBEDS
   =============================== */
function embedItem(action, displayName, used, userTag, reason, afterQty) {
  const out   = action === 'auslagerung';
  const color = out ? 0xED4245 : 0x57F287;
  const title = out ? '📤 Auslagerung' : '📥 Einlagerung';
  return new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .addFields(
      { name: 'Item', value: displayName, inline: true },
      { name: 'Menge', value: fmt(used), inline: true },
      { name: 'Neuer Bestand', value: fmt(afterQty), inline: true },
      { name: 'Grund', value: reason || '-', inline: false },
      { name: 'Benutzer', value: userTag, inline: false }
    )
    .setTimestamp(new Date());
}

function embedMoney(kind, plus, used, userTag, reason, after) {
  const isGG = kind === 'gruengeld';
  const dot  = isGG ? '🟢' : '⚫';
  const verb = plus ? (isGG ? 'Grüngeld Einzahlen' : 'Schwarzgeld Einzahlen')
                    : (isGG ? 'Grüngeld Auszahlen' : 'Schwarzgeld Auszahlen');
  const color = plus ? 0x57F287 : 0xED4245;
  return new EmbedBuilder()
    .setTitle(`${dot} ${verb}`)
    .setColor(color)
    .addFields(
      { name: 'Betrag', value: `${fmt(used)} $`, inline: true },
      { name: 'Neuer Stand', value: `${fmt(after)} $`, inline: true },
      { name: 'Grund', value: reason || '-', inline: false },
      { name: 'Benutzer', value: userTag, inline: false }
    )
    .setTimestamp(new Date());
}

function embedBalance(kind, amount) {
  const isGG = kind === 'gruengeld';
  return new EmbedBuilder()
    .setTitle(isGG ? '🟢 Grüngeld' : '⚫ Schwarzgeld')
    .setColor(isGG ? 0x57F287 : 0x2B2D31)
    .setDescription(`${fmt(amount)} $`)
    .setTimestamp(new Date());
}

/* ===============================
   Discord-Client & Panel
   =============================== */
const client = new Client({
  intents: [GatewayIntentBits.Guilds],
  partials: [Partials.Channel],
});

const BTN = {
  ITEM_PLUS: 'btn:item:plus',
  ITEM_MINUS:'btn:item:minus',
  GG_PLUS:   'btn:money:gruengeld:plus',
  GG_MINUS:  'btn:money:gruengeld:minus',
  SG_PLUS:   'btn:money:schwarzgeld:plus',
  SG_MINUS:  'btn:money:schwarzgeld:minus',
};

function panel() {
  const embed = new EmbedBuilder()
    .setTitle('📦 Lager- und Geldsystem')
    .setDescription('Wähle eine Aktion:')
    .setColor(0x5865F2)
    .setTimestamp(new Date());

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(BTN.ITEM_PLUS).setLabel('Item Einlagern').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(BTN.ITEM_MINUS).setLabel('Item Auslagern').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(BTN.GG_PLUS).setLabel('Grüngeld +').setStyle(ButtonStyle.Primary)
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(BTN.GG_MINUS).setLabel('Grüngeld -').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(BTN.SG_PLUS).setLabel('Schwarzgeld +').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(BTN.SG_MINUS).setLabel('Schwarzgeld -').setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [embed], components: [row1, row2] };
}

client.once(Events.ClientReady, () => {
  console.log(`✅ Eingeloggt als ${client.user.tag}`);
});

/* ===============================
   Interactions
   =============================== */
client.on(Events.InteractionCreate, async (interaction) => {
  try {
    // Slash-Commands
    if (interaction.isChatInputCommand()) {
      const cmd = interaction.commandName;
      await interaction.deferReply();

      if (cmd === 'startpanel') {
        await interaction.editReply(panel()); return;
      }

      if (cmd === 'lager') {
        const rows = db.prepare('SELECT name, qty FROM items WHERE qty>0 ORDER BY name COLLATE NOCASE').all();
        if (!rows.length) { await interaction.editReply({ content: '📭 Lager ist leer.' }); return; }
        const lines = rows.map(r => `• **${r.name}**: ${fmt(r.qty)}`).join('\n');
        const e = new EmbedBuilder().setTitle('📦 Lagerbestand').setDescription(lines).setColor(0x5865F2).setTimestamp(new Date());
        await interaction.editReply({ embeds: [e] }); return;
      }

      if (cmd === 'konto') {
        const { gruengeld, schwarzgeld } = getBalancesFromLogs();
        await interaction.editReply({ embeds: [embedBalance('gruengeld', gruengeld), embedBalance('schwarzgeld', schwarzgeld)] });
        return;
      }

      if (cmd === 'resetkonto') {
        const member = await interaction.guild.members.fetch(interaction.user.id);
        if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) {
          await interaction.editReply({ content: '❌ Dir fehlt die Berechtigung: Server verwalten.' }); return;
        }
        db.prepare("DELETE FROM logs WHERE name IN ('gruengeld','schwarzgeld')").run();
        await interaction.editReply({ content: '✅ Geld-Verlauf zurückgesetzt (Saldo 0/0).' }); return;
      }

      if (cmd === 'resetlager') {
        const member = await interaction.guild.members.fetch(interaction.user.id);
        if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) {
          await interaction.editReply({ content: '❌ Dir fehlt die Berechtigung: Server verwalten.' }); return;
        }
        db.prepare('UPDATE items SET qty=0').run();
        await interaction.editReply({ content: '✅ Alle Item-Bestände auf 0 gesetzt.' }); return;
      }
    }

    // Buttons → Modals
    if (interaction.isButton()) {
      const [_, kind, sub, sign] = interaction.customId.split(':');

      if (kind === 'item') {
        const plus = sub === 'plus';
        const modal = new ModalBuilder()
          .setCustomId(`modal:item:${plus ? 'plus' : 'minus'}`)
          .setTitle(plus ? 'Item Einlagern' : 'Item Auslagern')
          .addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_name').setLabel('Item').setStyle(TextInputStyle.Short).setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_qty').setLabel('Menge (Zahl)').setStyle(TextInputStyle.Short).setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reason').setLabel('Grund (Pflicht)').setStyle(TextInputStyle.Paragraph).setRequired(true))
          );
        await interaction.showModal(modal); return;
      }

      if (kind === 'money') {
        const moneyKind = sub; // 'gruengeld' | 'schwarzgeld'
        const plus = sign === 'plus';
        const modal = new ModalBuilder()
          .setCustomId(`modal:money:${moneyKind}:${plus ? 'plus' : 'minus'}`)
          .setTitle(`${moneyKind === 'gruengeld' ? 'Grüngeld' : 'Schwarzgeld'} ${plus ? '+' : '-'}`)
          .addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel('Betrag (Zahl)').setStyle(TextInputStyle.Short).setRequired(true)),
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reason').setLabel('Grund (Pflicht)').setStyle(TextInputStyle.Paragraph).setRequired(true))
          );
        await interaction.showModal(modal); return;
      }
    }

    // Modal submits
    if (interaction.isModalSubmit()) {
      const id = interaction.customId;

      if (id.startsWith('modal:item:')) {
        await interaction.deferReply();
        const plus    = id.endsWith('plus');
        const display = interaction.fields.getTextInputValue('item_name').trim();
        const rawQty  = interaction.fields.getTextInputValue('item_qty');
        const qty     = parseInt(String(rawQty).replace(/[^\d-]/g, ''), 10);
        const reason  = interaction.fields.getTextInputValue('reason').trim();

        if (!Number.isInteger(qty) || qty <= 0) { await interaction.editReply({ content: '❌ Bitte ganze Zahl > 0 eingeben.' }); return; }

        try {
          const { used, after } = adjustItem(display, qty, plus, interaction.user.id, reason);
          if (!used && !plus) { await interaction.editReply({ content: 'ℹ️ Bestand ist 0 – nichts ausgelagert.' }); return; }
          const card = embedItem(plus ? 'einlagerung' : 'auslagerung', display, used, interaction.user.tag, reason, after);
          await interaction.editReply({ embeds: [card] });
        } catch (e) {
          const msg = e.code === 'SQLITE_READONLY' ? 'Datenbank schreibgeschützt. Prüfe DB_PATH & Rechte.' : e.message;
          await interaction.editReply({ content: `❌ ${msg}` });
        }
        return;
      }

      if (id.startsWith('modal:money:')) {
        await interaction.deferReply();
        const [, , moneyKind, sign] = id.split(':');
        const plus = sign === 'plus';

        const rawInput = interaction.fields.getTextInputValue('amount');
        let amount = parseHumanInt(rawInput);
        if (!Number.isFinite(amount)) amount = 0;
        if (plus) amount = Math.abs(amount);

        const reason = interaction.fields.getTextInputValue('reason').trim();
        if (!Number.isInteger(amount) || amount <= 0) { await interaction.editReply({ content: '❌ Bitte Zahl > 0 eingeben.' }); return; }

        try {
          const { used, after } = adjustMoney(moneyKind, amount, plus, interaction.user.id, reason);
          const card = embedMoney(moneyKind, plus, used, interaction.user.tag, reason, after);
          await interaction.editReply({ embeds: [card] });
        } catch (e) {
          const msg = e.code === 'SQLITE_READONLY' ? 'Datenbank schreibgeschützt. Prüfe DB_PATH & Rechte.' : e.message;
          await interaction.editReply({ content: `❌ ${msg}` });
        }
        return;
      }
    }
  } catch (err) {
    console.error('INTERACTION_ERR:', err);
    if (interaction.isRepliable()) {
      try {
        if (interaction.deferred || interaction.replied) await interaction.editReply({ content: `❌ Unerwarteter Fehler: ${err.message}` });
        else await interaction.reply({ content: `❌ Unerwarteter Fehler: ${err.message}`, ephemeral: true });
      } catch {}
    }
  }
});

/* Globale Fehler abfangen */
process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));
process.on('uncaughtException', (e) => console.error('uncaughtException:', e));

/* Start */
const { DISCORD_TOKEN, SKIP_LOGIN } = process.env;
// Allow a developer mode that skips logging in to Discord so the app can be
// exercised locally (DB creation, command handlers) without a valid token.
if (SKIP_LOGIN === 'true' || SKIP_LOGIN === '1') {
  console.log('⚠️ SKIP_LOGIN enabled — not connecting to Discord (dev dry-run).');
} else {
  if (!DISCORD_TOKEN) {
    console.error('❌ DISCORD_TOKEN fehlt in .env');
    process.exit(1);
  }
  client.login(DISCORD_TOKEN);
}

// Webserver für Render starten
keepAlive();