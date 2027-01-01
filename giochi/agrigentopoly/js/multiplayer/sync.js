// js/multiplayer/sync.js
let lastDisconnectSyncAt = 0;

async function syncGameState() {
    if (!isOnline || !roomId) return;

    const d1Text = document.getElementById('dice1').textContent;
    const d2Text = document.getElementById('dice2').textContent;
    const resText = document.getElementById('dice-result').textContent;

    try {
        await window.db.collection("games").doc(roomId).update({
            players: players,
            currentPlayerIndex: currentPlayerIndex,
            diceRolled: diceRolled,
            lastDiceRoll: lastDiceRoll,
            boardSpaces: boardSpaces,
            d1: parseInt(d1Text) || 1,
            d2: parseInt(d2Text) || 1,
            diceResultText: resText,
            auctionData: auctionData,
            tradeData: tradeData,
            gameLogs: gameLogs
        });
    } catch (e) {
        console.error("Errore syncGameState:", e);
    }
}

async function markPlayerDisconnected() {
    if (!isOnline || !roomId || myPlayerId === null || !window.db) return;

    const now = Date.now();
    if (now - lastDisconnectSyncAt < 3000) return;
    lastDisconnectSyncAt = now;

    const me = players[myPlayerId];
    if (!me || isPlayerUnavailable(me) || me.isDisconnected) return;

    const gameRef = window.db.collection("games").doc(roomId);
    try {
        await window.db.runTransaction(async (transaction) => {
            const doc = await transaction.get(gameRef);
            if (!doc.exists) return;

            const data = doc.data();
            const p = data.players?.[myPlayerId];
            if (!p || p.isBankrupt || p.seatReleased || p.isDisconnected) return;

            p.isDisconnected = true;
            p.disconnectedAt = now;
            p.seatLockedUntil = now + SEAT_GRACE_MS;

            const logEntry = {
                time: new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }),
                text: `⏳ ${p.name} si è disconnesso: posto riservato per 60s.`
            };
            const updatedLogs = [logEntry, ...(data.gameLogs || [])].slice(0, 35);

            transaction.update(gameRef, {
                players: data.players,
                gameLogs: updatedLogs
            });
        });
    } catch (e) {
        console.error("Errore markPlayerDisconnected:", e);
    }
}

async function clearPlayerDisconnectedFlag() {
    if (!isOnline || !roomId || myPlayerId === null || !window.db) return;

    const me = players[myPlayerId];
    if (!me || !me.isDisconnected || me.seatReleased) return;

    const gameRef = window.db.collection("games").doc(roomId);
    try {
        await window.db.runTransaction(async (transaction) => {
            const doc = await transaction.get(gameRef);
            if (!doc.exists) return;

            const data = doc.data();
            const p = data.players?.[myPlayerId];
            if (!p || !p.isDisconnected || p.seatReleased) return;

            p.isDisconnected = false;
            p.disconnectedAt = null;
            p.seatLockedUntil = null;

            transaction.update(gameRef, { players: data.players });
        });
    } catch (e) {
        console.error("Errore clearPlayerDisconnectedFlag:", e);
    }
}

async function releaseExpiredSeat(playerIndex) {
    if (!isOnline || !roomId || !window.db) return;

    const gameRef = window.db.collection("games").doc(roomId);
    try {
        await window.db.runTransaction(async (transaction) => {
            const doc = await transaction.get(gameRef);
            if (!doc.exists) return;

            const data = doc.data();
            const target = data.players?.[playerIndex];
            if (!target || target.seatReleased || target.isBankrupt) return;
            if (!target.isDisconnected || !target.disconnectedAt) return;

            const deadline = target.seatLockedUntil || (target.disconnectedAt + SEAT_GRACE_MS);
            if (Date.now() <= deadline) return;

            target.isBankrupt = true;
            target.seatReleased = true;
            target.isDisconnected = false;
            target.money = 0;
            target.inJail = false;

            const releasedProps = [];
            if (data.boardSpaces) {
                Object.keys(data.boardSpaces).forEach((pos) => {
                    const space = data.boardSpaces[pos];
                    if (space && space.owner === playerIndex) {
                        space.owner = null;
                        space.houses = 0;
                        space.mortgaged = false;
                        releasedProps.push(space.name);
                    }
                });
            }

            let nextTurn = data.currentPlayerIndex;
            let nextDiceRolled = data.diceRolled;
            const activePlayers = data.players.filter((p) => !p.isBankrupt && !p.seatReleased);

            if (activePlayers.length > 1 && data.currentPlayerIndex === playerIndex) {
                let guard = 0;
                do {
                    nextTurn = (nextTurn + 1) % data.players.length;
                    guard++;
                } while (
                    (data.players[nextTurn].isBankrupt || data.players[nextTurn].seatReleased) &&
                    guard <= data.players.length
                );
                nextDiceRolled = false;
            }

            let nextAuction = data.auctionData || null;
            if (nextAuction && nextAuction.status === "active") {
                const bidderId = nextAuction.activeBidders?.[nextAuction.turnIndex];
                if (bidderId === playerIndex || nextAuction.sellerId === playerIndex) {
                    nextAuction = null;
                }
            }

            let nextTrade = data.tradeData || null;
            if (nextTrade && nextTrade.status === "pending" &&
                (nextTrade.fromId === playerIndex || nextTrade.toId === playerIndex)) {
                nextTrade = null;
            }

            const propNote = releasedProps.length > 0
                ? ` Proprietà alla Banca: ${releasedProps.join(', ')}.`
                : '';
            const logEntry = {
                time: new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }),
                text: `🚪 ${target.name} non è rientrato entro 60s ed è stato eliminato.${propNote}`
            };
            const updatedLogs = [logEntry, ...(data.gameLogs || [])].slice(0, 35);

            transaction.update(gameRef, {
                players: data.players,
                boardSpaces: data.boardSpaces,
                currentPlayerIndex: nextTurn,
                diceRolled: nextDiceRolled,
                auctionData: nextAuction,
                tradeData: nextTrade,
                gameLogs: updatedLogs
            });
        });
    } catch (e) {
        console.error("Errore releaseExpiredSeat:", e);
    }
}

async function executeAtomicPropertyPurchase(playerIndex, position) {
    if (!isOnline || !roomId) return;
    const gameRef = window.db.collection("games").doc(roomId);

    try {
        await window.db.runTransaction(async (transaction) => {
            const doc = await transaction.get(gameRef);
            if (!doc.exists) return;

            const data = doc.data();
            const remoteSpace = data.boardSpaces[position];
            const remotePlayer = data.players[playerIndex];

            if (!remoteSpace || remoteSpace.owner !== null) {
                throw new Error("ALREADY_OWNED");
            }
            if (remotePlayer.money < remoteSpace.price) {
                throw new Error("NO_FUNDS");
            }

            remotePlayer.money -= remoteSpace.price;
            remoteSpace.owner = playerIndex;

            const logEntry = {
                time: new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }),
                text: `🏷️ ${remotePlayer.name} acquista ${remoteSpace.name} per ${remoteSpace.price} €.`
            };
            const updatedLogs = [logEntry, ...(data.gameLogs || [])].slice(0, 35);

            players[playerIndex].money = remotePlayer.money;
            boardSpaces[position].owner = playerIndex;
            gameLogs = updatedLogs;

            transaction.update(gameRef, {
                players: data.players,
                boardSpaces: data.boardSpaces,
                gameLogs: updatedLogs
            });
        });

        updatePlayersUI();
        updateSpaceVisuals(position);
        renderGameLogs();
    } catch (e) {
        console.error("Errore acquisto atomico:", e);
        if (e.message === "ALREADY_OWNED") {
            await showGameAlert("Troppo Tardi!", "Questa proprietà è già stata acquistata!", "⚠️");
        }
    }
}

async function executeAtomicTrade(proposal) {
    if (!isOnline || !roomId) return;
    const gameRef = window.db.collection("games").doc(roomId);

    try {
        await window.db.runTransaction(async (transaction) => {
            const doc = await transaction.get(gameRef);
            if (!doc.exists) return;

            const data = doc.data();
            const fromP = data.players[proposal.fromId];
            const toP = data.players[proposal.toId];

            fromP.money -= proposal.offerMoney;
            toP.money += proposal.offerMoney;

            toP.money -= proposal.requestMoney;
            fromP.money += proposal.requestMoney;

            proposal.offerProps.forEach(pos => {
                if (data.boardSpaces[pos]) data.boardSpaces[pos].owner = proposal.toId;
            });
            proposal.requestProps.forEach(pos => {
                if (data.boardSpaces[pos]) data.boardSpaces[pos].owner = proposal.fromId;
            });

            const logEntry = {
                time: new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }),
                text: `🤝 Scambio completato tra ${fromP.name} e ${toP.name}!`
            };
            const updatedLogs = [logEntry, ...(data.gameLogs || [])].slice(0, 35);
            const finishedTrade = { ...proposal, status: 'accepted' };

            transaction.update(gameRef, {
                players: data.players,
                boardSpaces: data.boardSpaces,
                tradeData: finishedTrade,
                gameLogs: updatedLogs
            });
        });
    } catch (e) {
        console.error("Errore scambio atomico:", e);
    }
}