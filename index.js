const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const admin = require('firebase-admin');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

try {
    if (process.env.FIREBASE_CONFIG) {
        admin.initializeApp({
            credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_CONFIG)),
            databaseURL: "https://your-database-name.firebaseio.com"
        });
        console.log("फायरबेस सफलतापूर्वक जुड़ गया है! 🔥");
    } else {
        console.log("फायरबेस अभी लोकल (Dummy) मोड में चल रहा है...");
    }
} catch (e) {
    console.error("फायरबेस सेटअप एरर:", e.message);
}

const db = admin.apps.length ? admin.database() : null;

let gameStatus = "BETTING"; 
let timer = 30; 
let history = ["Apple", "Fish", "Lemon", "Banana", "Orange", "Watermelon", "Apple", "Fish", "Lemon"]; 

let memoryWallets = new Map(); 
let currentRoundBets = new Map(); 
const rateLimiter = new Map();

const ITEMS = ["Apple", "Fish", "Lemon", "Banana", "Orange", "Watermelon"];
const MULTIPLIERS = { "Apple": 5, "Fish": 10, "Lemon": 15, "Banana": 25, "Orange": 45, "Watermelon": 5 };

setInterval(() => {
    try {
        timer--;

        if (timer <= 0) {
            if (gameStatus === "BETTING") {
                gameStatus = "SPIN";
                timer = 8;
                processWinnersAndSyncFirebase(); 
            } else {
                gameStatus = "BETTING";
                timer = 30;
                currentRoundBets.clear(); 
            }
        }

        io.emit("game_tick", {
            gameStatus: gameStatus,
            timer: timer,
            history: history.slice(-15)
        });

    } catch (error) {
        console.error("गेम लूप एरर गार्ड:", error.message);
    }
}, 1000);

function processWinnersAndSyncFirebase() {
    try {
        const winningItem = ITEMS[Math.floor(Math.random() * ITEMS.length)];
        history.push(winningItem);
        if (history.length > 15) history.shift();

        let roundLeaderboard = [];

        currentRoundBets.forEach((bet, userId) => {
            let wonAmount = 0;
            if (bet.predictedItem === winningItem) {
                const multiplier = MULTIPLIERS[winningItem] || 5;
                wonAmount = Math.floor(bet.amount * multiplier);

                let currentBal = memoryWallets.get(userId) || 0;
                memoryWallets.set(userId, currentBal + wonAmount);

                roundLeaderboard.push({
                    userId: userId,
                    userName: bet.userName || `यूजर_${userId.slice(-4)}`,
                    profilePic: bet.profilePic || "https://placeholder.com/dp.png",
                    wonAmount: wonAmount
                });

                io.to(bet.socketId).emit("wallet_updated", {
                    balance: memoryWallets.get(userId),
                    message: `बधाई हो! आप +${wonAmount} जीत गए!`
                });
            }

            if (db) {
                const finalUserBal = memoryWallets.get(userId) || 0;
                db.ref(`users/${userId}/coins`).set(finalUserBal).catch(err => {
                    console.error("फायरबेस सिंक एरर:", err.message);
                });
            }
        });

        roundLeaderboard.sort((a, b) => b.wonAmount - a.wonAmount);
        const top3Winners = roundLeaderboard.slice(0, 3);

        io.emit("round_result", { 
            winningItem: winningItem,
            topWinners: top3Winners 
        });

    } catch (error) {
        console.error("पेआउट प्रोसेसिंग एरर:", error.message);
    }
}

io.on("connection", (socket) => {
    socket.emit("sync_package", {
        gameStatus: gameStatus,
        timer: timer,
        history: history.slice(-15)
    });

    socket.on("place_bet", (data) => {
        try {
            const { userId, userName, profilePic, amount, predictedItem } = data;
            const now = Date.now();

            const lastTouch = rateLimiter.get(userId) || 0;
            if (now - lastTouch < 100) {
                return socket.emit("bet_error", { message: "कृपया धीरे क्लिक करें!" });
            }
            rateLimiter.set(userId, now);

            if (gameStatus !== "BETTING") {
                return socket.emit("bet_error", { message: "बेटिंग का समय समाप्त!" });
            }

            const cleanAmount = Math.floor(amount);
            if (!cleanAmount || cleanAmount <= 0 || isNaN(cleanAmount)) {
                return socket.emit("bet_error", { message: "अмауन्ट सही नहीं है!" });
            }

            if (currentRoundBets.has(userId)) {
                return socket.emit("bet_error", { message: "आप इस राउंड में बेट लगा चुके हैं!" });
            }

            let currentBalance = memoryWallets.get(userId) || 10000; 
            if (currentBalance < cleanAmount) {
                return socket.emit("bet_error", { message: "बैलेंस कम है!" });
            }

            currentBalance -= cleanAmount;
            memoryWallets.set(userId, currentBalance);

            currentRoundBets.set(userId, {
                socketId: socket.id,
                userName: userName,
                profilePic: profilePic,
                amount: cleanAmount,
                predictedItem: predictedItem
            });

            socket.emit("wallet_updated", {
                balance: currentBalance,
                message: "बेट लग गई!"
            });

        } catch (error) {
            console.error("बेटिंग एरर संभाला गया:", error.message);
        }
    });

    socket.on("disconnect", () => {
        rateLimiter.delete(socket.id);
    });
});

process.on('uncaughtException', (err) => {
    console.error('क्रिटिकल एरर आया पर गेम सेफ है 🛡️:', err.message);
});
process.on('unhandledRejection', (reason) => {
    console.error('प्रॉमिस रिजेक्शन गार्ड 🛡️:', reason);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`GreedyBaby का नया ज़ीरो-लैग बैकएंड पोर्ट ${PORT} पर लाइव है...`);
});

