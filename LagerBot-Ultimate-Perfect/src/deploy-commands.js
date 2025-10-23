import 'dotenv/config';
import { REST, Routes, SlashCommandBuilder } from 'discord.js';

const commands = [
  new SlashCommandBuilder()
    .setName('startpanel')
    .setDescription('Zeigt das Haupt-Panel mit allen Buttons an'),

  new SlashCommandBuilder()
    .setName('lager')
    .setDescription('Zeigt den aktuellen Lagerbestand an'),

  new SlashCommandBuilder()
    .setName('konto')
    .setDescription('Zeigt den aktuellen Kontostand (Grün/Schwarz) an'),

  new SlashCommandBuilder()
    .setName('resetkonto')
    .setDescription('Setzt alle Geld-Buchungen zurück (Server-Verwaltung nötig)'),

  new SlashCommandBuilder()
    .setName('resetlager')
    .setDescription('Setzt alle Lager-Bestände auf 0 (Server-Verwaltung nötig)')
];

const rest = new REST().setToken(process.env.DISCORD_TOKEN);

try {
  console.log('Slash-Commands werden neu registriert...');

  if (process.env.GUILD_ID) {
    // Nur für einen Server (schneller, für Entwicklung)
    await rest.put(
      Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
      { body: commands }
    );
    console.log('✅ Commands für Server registriert');
  } else {
    // Global (kann bis zu 1h dauern)
    await rest.put(
      Routes.applicationCommands(process.env.CLIENT_ID),
      { body: commands }
    );
    console.log('✅ Commands global registriert');
  }
} catch (error) {
  console.error('❌ Fehler beim Registrieren:', error);
}
