// js/multiplayer/listener.js
let seatExpiryTimeoutId = null;

function isSeatCoordinator() {
    if (!isOnline || myPlayerId === null) return false;
    const host = players[0];
    if (host && !host.isBankrupt && !host.seatReleased && !host.isDisconnected) {
        return myPlayerId === 0;
    }
    const firstActive = players.find((p) => p && !p.isBankrupt && !p.seatReleased && !p.isDisconnected);
    return firstActive ? firstActive.id === myPlayerId : false;
}

function scheduleSeatExpiryChecks() {
    if (seatExpiryTimeoutId) {
        clearTimeout(seatExpiryTimeoutId);
        seatExpiryTimeoutId = null;
    }
    if (!isOnline || !Array.isArray(players)) return;

    const now = Date.now();
    let nearestRemainingMs = null;
    const expiredIndices = [];

    players.forEach((p, idx) => {
        if (!p || p.isBankrupt || p.seatReleased || !p.isDisconnected || !p.disconnectedAt) return;
        const deadline = getSeatDeadline(p);
        const remaining = deadline - now;
        if (remaining <= 0) {
            expiredIndices.push(idx);
        } else if (nearestRemainingMs === null || remaining < nearestRemainingMs) {
            nearestRemainingMs = remaining;
        }
    });

    if (isSeatCoordinator()) {
        expiredIndices.forEach((idx) => releaseExpiredSeat(idx));
    }

    if (nearestRemainingMs !== null) {
        seatExpiryTimeoutId = setTimeout(() => {
            scheduleSeatExpiryChecks();
        }, Math.min(nearestRemainingMs + 150, SEAT_GRACE_MS));
    }
}

function ascoltaCambiamentiPartita() {
    const col = getAgrigentopolyCollection();
    if (!col || !roomId) return;

    col.doc(roomId).onSnapshot((doc) => {
        if (!doc.exists) return;

        const data = doc.data();
        const incomingVersion = Number(data.stateVersion) || 0;
        if (typeof localStateVersion !== 'undefined') {
            if (incomingVersion > 0 && incomingVersion < localStateVersion) {
                return;
            }
            if (incomingVersion > 0) {
                localStateVersion = incomingVersion;
            }
        }

        players = (data.players || players).map((p) => ({
            ...p,
            position: Number(p.position) || 0,
            money: Number(p.money) || 0,
            jailTurns: Number(p.jailTurns) || 0,
            consecutiveDoubles: Number(p.consecutiveDoubles) || 0
        }));
        currentPlayerIndex = data.currentPlayerIndex !== undefined ? Number(data.currentPlayerIndex) : currentPlayerIndex;
        diceRolled = data.diceRolled !== undefined ? Boolean(data.diceRolled) : diceRolled;
        lastDiceRoll = data.lastDiceRoll !== undefined ? Number(data.lastDiceRoll) : lastDiceRoll;
        auctionData = data.auctionData || null;
        tradeData = data.tradeData || null;
        gameLogs = data.gameLogs || gameLogs;

        const me = players[myPlayerId];
        if (me && me.seatReleased) {
            clearSessionState();
            isOnline = false;
            if (seatExpiryTimeoutId) {
                clearTimeout(seatExpiryTimeoutId);
                seatExpiryTimeoutId = null;
            }
            window.location.reload();
            return;
        }

        if (data.boardSpaces) {
            Object.keys(data.boardSpaces).forEach(pos => {
                if (boardSpaces[pos]) {
                    boardSpaces[pos].owner = data.boardSpaces[pos].owner !== undefined ? data.boardSpaces[pos].owner : null;
                    boardSpaces[pos].houses = data.boardSpaces[pos].houses !== undefined ? Number(data.boardSpaces[pos].houses) : 0;
                    boardSpaces[pos].mortgaged = data.boardSpaces[pos].mortgaged !== undefined ? Boolean(data.boardSpaces[pos].mortgaged) : false;
                }
            });
        }

        if (data.d1) {
            document.getElementById('dice1').textContent = data.d1;
            document.getElementById('dice2').textContent = data.d2;

            if (auctionData && auctionData.status === "active") {
                document.getElementById('dice-result').textContent = `🔨 Asta in corso per ${boardSpaces[auctionData.propertyPos].name}...`;
                document.getElementById('dice-result').style.color = "#e74c3c";
            } else {
                document.getElementById('dice-result').textContent = data.diceResultText;
                document.getElementById('dice-result').style.color = "#f1c40f";
            }
        }

        // Allinea visibilità bottoni Lancia Dadi / Passa il Turno
        if (currentPlayerIndex === myPlayerId) {
            if (diceRolled) {
                document.getElementById('btn-roll').style.display = 'none';
                document.getElementById('btn-next').style.display = 'block';
            } else {
                document.getElementById('btn-roll').style.display = 'block';
                document.getElementById('btn-next').style.display = 'none';
            }
        } else {
            document.getElementById('btn-roll').style.display = diceRolled ? 'none' : 'block';
            document.getElementById('btn-next').style.display = diceRolled ? 'block' : 'none';
        }

        if (data.status === "playing") {
            document.getElementById('setup-screen').style.display = 'none';
            document.getElementById('game-ui').style.display = '';
        } else {
            const list = document.getElementById('players-list-setup');
            list.innerHTML = '';
            players.forEach(p => {
                if (p.seatReleased) return;
                const li = document.createElement('li');
                li.textContent = `${p.token} ${p.name} ${p.id === 0 ? '(Host)' : ''} ${p.isDisconnected ? '(Disconnesso)' : ''}`;
                list.appendChild(li);
            });

            if (myPlayerId === 0 && players.filter(p => !p.seatReleased).length >= 2) {
                document.getElementById('btn-start-online').style.display = 'block';
            }
        }

        updatePlayersUI();
        updateBoardTokens();
        renderGameLogs();
        Object.keys(boardSpaces).forEach(pos => updateSpaceVisuals(pos));

        scheduleSeatExpiryChecks();

        if (typeof handleOnlineAuction === 'function') {
            handleOnlineAuction();
        }
        if (typeof handleOnlineTrade === 'function') {
            handleOnlineTrade();
        }
    });
}
