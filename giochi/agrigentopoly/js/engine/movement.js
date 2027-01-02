// 5-movement.js
function normalizeBoardPos(pos) {
    const n = Number(pos);
    if (!Number.isFinite(n)) return 0;
    return ((Math.trunc(n) % 40) + 40) % 40;
}

function setTurnButtons(showRoll) {
    const btnRoll = document.getElementById('btn-roll');
    const btnNext = document.getElementById('btn-next');
    if (btnRoll) btnRoll.style.display = showRoll ? 'block' : 'none';
    if (btnNext) btnNext.style.display = showRoll ? 'none' : 'block';
}

async function rollDice() {
    if (diceRolled) return;

    const player = players[currentPlayerIndex];
    if (!player || player.isBankrupt || player.seatReleased) return;

    if (isOnline && currentPlayerIndex !== myPlayerId) {
        await showGameAlert("Non è il tuo turno", "Attendi che l'altro giocatore finisca la sua mossa.", "⏳");
        return;
    }

    if (player.inJail) {
        const payBail = await showGameConfirm(
            "Sei in Prigione! 🚨",
            `${player.name}, vuoi pagare 50 € di cauzione per uscire subito ed effettuare il lancio?`,
            "🚓",
            "Paga 50 €",
            "Tenta il Doppio"
        );
        if (payBail) {
            if (player.money >= 50) {
                player.money -= 50;
                player.inJail = false;
                player.jailTurns = 0;
                addGameLog(`🔓 ${player.name} paga 50 € di cauzione ed esce di prigione.`);
                updatePlayersUI();
                saveGame();
                await showGameAlert("Libero!", "Sei uscito di prigione pagando la cauzione!", "🔓");
            } else {
                await showGameAlert("Fondi Insufficienti", "Non hai abbastanza soldi! Devi tentare di fare un doppio.", "💸");
            }
        }
    }

    diceRolled = true;
    setTurnButtons(false);

    const d1 = Math.floor(Math.random() * 6) + 1;
    const d2 = Math.floor(Math.random() * 6) + 1;
    const totale = d1 + d2;
    lastDiceRoll = totale;
    const isDouble = (d1 === d2);

    const dice1El = document.getElementById('dice1');
    const dice2El = document.getElementById('dice2');

    if (dice1El) dice1El.style.transform = 'rotate(360deg)';
    if (dice2El) dice2El.style.transform = 'rotate(-360deg)';

    setTimeout(async () => {
        try {
            if (dice1El) {
                dice1El.textContent = d1;
                dice1El.style.transform = 'none';
            }
            if (dice2El) {
                dice2El.textContent = d2;
                dice2El.style.transform = 'none';
            }

            const resultEl = document.getElementById('dice-result');
            if (resultEl) resultEl.textContent = `Hai fatto ${totale}!`;
            addGameLog(`🎲 ${player.name} tira ${d1} + ${d2} = ${totale}${isDouble ? ' (Doppio!)' : ''}`);

            if (player.inJail) {
                if (isDouble) {
                    if (resultEl) resultEl.textContent += ' 🔓 Doppio! Sei Libero!';
                    player.inJail = false;
                    player.jailTurns = 0;
                    player.consecutiveDoubles = 0;
                    addGameLog(`🔓 ${player.name} fa doppio ed esce di prigione!`);
                    await moveCurrentPlayer(totale);
                    setTurnButtons(false);
                } else {
                    player.jailTurns = (Number(player.jailTurns) || 0) + 1;
                    if (resultEl) resultEl.textContent += ' 🔒 Niente doppio. Resti dentro.';
                    if (player.jailTurns >= 3) {
                        await showGameAlert("Fine Pena", "Sei rimasto dentro per 3 turni. Paghi 50 € di multa forzata ed esci.", "⚖️");
                        if (player.money < 50) {
                            await handleBankruptcy(currentPlayerIndex, null);
                        } else {
                            player.money -= 50;
                            player.inJail = false;
                            player.jailTurns = 0;
                            addGameLog(`⚖️ ${player.name} sconta 3 turni, paga 50 € ed esce.`);
                            updatePlayersUI();
                            await moveCurrentPlayer(totale);
                        }
                    }
                    setTurnButtons(false);
                }
            } else {
                if (isDouble) {
                    player.consecutiveDoubles = (Number(player.consecutiveDoubles) || 0) + 1;
                    if (player.consecutiveDoubles === 3) {
                        if (resultEl) resultEl.textContent += ' 🚨 3 Doppi! Eccesso di velocità!';
                        player.consecutiveDoubles = 0;
                        addGameLog(`🚨 ${player.name} fa 3 doppi di fila e finisce in prigione!`);
                        await sendToJail(currentPlayerIndex);
                        return;
                    }
                } else {
                    player.consecutiveDoubles = 0;
                }

                await moveCurrentPlayer(totale);

                if (isDouble && !player.isBankrupt && !player.seatReleased && !player.inJail) {
                    if (resultEl) resultEl.textContent += ' 🏆 Doppi! Tira di nuovo!';
                    diceRolled = false;
                    setTurnButtons(true);
                } else {
                    setTurnButtons(false);
                }
            }

            saveGame();
        } catch (err) {
            console.error("Errore durante il turno:", err);
            diceRolled = false;
            setTurnButtons(true);
        }
    }, 200);
}

async function moveCurrentPlayer(steps) {
    const player = players[currentPlayerIndex];
    if (!player) return;

    const oldPos = normalizeBoardPos(player.position);
    const rawNewPos = oldPos + Number(steps);
    const newPos = normalizeBoardPos(rawNewPos);

    if (rawNewPos >= 40) {
        player.money += 200;
        addGameLog(`💵 ${player.name} passa dal VIA e ritira 200 €.`);
        updatePlayersUI();
        await showGameAlert("Passaggio dal VIA!", `${player.name} è passato dal VIA! Incassa 200 €.`, "💵");
    }

    player.position = newPos;
    updateBoardTokens();
    saveGame();

    await new Promise(r => setTimeout(r, 300));
    await handleSpaceAction(currentPlayerIndex, newPos);
}

async function jumpToSpace(playerIndex, targetSpace, checkVia) {
    const player = players[playerIndex];
    if (!player) return;

    const safeTarget = normalizeBoardPos(targetSpace);
    const currentPos = normalizeBoardPos(player.position);

    if (checkVia && safeTarget < currentPos) {
        player.money += 200;
        addGameLog(`💵 ${player.name} passa dal VIA e ritira 200 €.`);
        updatePlayersUI();
        await showGameAlert("Passaggio dal VIA!", `${player.name} passa dal VIA! Incassa 200 €.`, "💵");
    }

    player.position = safeTarget;
    updateBoardTokens();
    saveGame();

    await new Promise(r => setTimeout(r, 300));
    await handleSpaceAction(playerIndex, safeTarget);
}

async function endTurn() {
    diceRolled = false;
    const activePlayers = players.filter(p => !p.isBankrupt && !p.seatReleased);

    if (activePlayers.length === 0) {
        const btnRoll = document.getElementById('btn-roll');
        const btnNext = document.getElementById('btn-next');
        if (btnRoll) btnRoll.disabled = true;
        if (btnNext) btnNext.disabled = true;
        saveGame();
        return;
    }

    if (activePlayers.length === 1) {
        addGameLog(`👑 ${activePlayers[0].name} vince la partita!`);
        await showGameAlert("PARTITA TERMINATA!", `🏆 HA VINTO ${activePlayers[0].name}!!! È il padrone assoluto di Agrigento!`, "👑");
        const btnRoll = document.getElementById('btn-roll');
        const btnNext = document.getElementById('btn-next');
        if (btnRoll) btnRoll.disabled = true;
        if (btnNext) btnNext.disabled = true;
        saveGame();
        return;
    }

    let guard = 0;
    do {
        currentPlayerIndex = (currentPlayerIndex + 1) % players.length;
        guard++;
    } while ((players[currentPlayerIndex].isBankrupt || players[currentPlayerIndex].seatReleased) && guard <= players.length);

    players[currentPlayerIndex].consecutiveDoubles = 0;

    const resultEl = document.getElementById('dice-result');
    if (resultEl) resultEl.textContent = '';
    setTurnButtons(true);

    updatePlayersUI();
    saveGame();

    if (players[currentPlayerIndex].isSkipped) {
        players[currentPlayerIndex].isSkipped = false;
        addGameLog(`🚦 ${players[currentPlayerIndex].name} salta il turno nel traffico.`);
        await showGameAlert("Turno Saltato!", `🚦 Il turno di ${players[currentPlayerIndex].name} viene saltato! È bloccato alla rotonda.`, "🚦");
        saveGame();
        await endTurn();
    }
}
