# 🤖 LagerBot - Discord Inventory & Economy System

Ein professioneller Discord Bot mit Lager-System (Items) und Geldsystem (Grün/Schwarz Geld) mit interaktiven Buttons und SQLite-Datenbank.

## ✨ Features

- 💰 **Duales Geldsystem** - Grünes und schwarzes Geld
- 📦 **Lager-System** - Items verwalten und handeln
- 🔘 **Interactive Buttons** - Moderne Discord UI
- 📊 **SQLite Datenbank** - Zuverlässige Datenspeicherung
- 📝 **Logging System** - Vollständige Aktivitätslogs
- 🛡️ **Error Handling** - Robuste Fehlerbehandlung

## 🚀 Deployment

### Render.com (Empfohlen)
1. Repository zu GitHub pushen
2. Render mit GitHub verbinden
3. **WICHTIG:** Root Directory **LEER LASSEN**
4. Environment Variables setzen (siehe unten)

### Andere Plattformen
- ✅ Railway
- ✅ Replit  
- ✅ Heroku
- ✅ VPS/Dedicated Server

## 🔧 Environment Variables

```bash
DISCORD_TOKEN=your_discord_bot_token
CLIENT_ID=your_client_id
GUILD_ID=your_guild_id
DB_PATH=./data/lager.db
NODE_ENV=production
```

## 📋 Render Settings

```
Service Type: Web Service
Root Directory: (KOMPLETT LEER LASSEN!)
Build Command: npm install
Start Command: npm start
Node Version: 20.x (automatisch)
```

## 🛠️ Local Development

```bash
# Clone repository
git clone your-repo-url
cd lagerbot

# Install dependencies
npm install

# Setup environment
cp .env.example .env
# Edit .env with your tokens

# Deploy commands to Discord
npm run deploy

# Start bot
npm start
```

## 📁 Project Structure

```
├── src/
│   ├── index.js           # Main bot file
│   └── deploy-commands.js # Command deployment
├── data/
│   └── lager.db          # SQLite database
├── package.json          # Dependencies & scripts
└── README.md            # This file
```

## 🤝 Commands

- `/lager` - Lager-System verwalten
- `/geld` - Geldsystem verwenden
- `/balance` - Kontostand anzeigen
- Und viele mehr!

## 📄 License

MIT License - Siehe LICENSE Datei für Details.

---

Made with ❤️ for Discord | Node.js 20.x | SQLite | Discord.js v14