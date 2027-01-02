// 6-gameplay-actions.js

async function drawCard() {
    const cardBox = document.getElementById('card-box');
    const player = players[currentPlayerIndex];
    if (!player) return;

    if (cardBox) cardBox.className = "card-display a-sorte";

    const randIdx = Math.floor(Math.random() * carteSorte.length);
    const card = carteSorte[randIdx];

    if (cardBox) {
        cardBox.innerHTML = `<div class="card-type-label" style="color:#8e44ad">🃏 A Sorte</div><div>"${card.text}"</div>`;
    }
    addGameLog(`🃏 ${player.name} pesca A Sorte: "${card.text}"`);
    await showGameAlert("🃏 Carta A Sorte", card.text, "🃏");

    let moneyChanged = false;

    if (card.value && card.value > 0) {
        player.money += card.value;
        moneyChanged = true;
    }

    const cost = card.cost || 0;
    if (cost > 0) {
        if (player.money < cost) {
            if (!isOnline || currentPlayerIndex === myPlayerId) {
                await showGameAlert("🚨 DEFAULT Imminente!", "Non hai fondi sufficienti per pagare l'imprevisto. Vendi case o ipoteca terreni!", "⚠️");
                await manageProperties(currentPlayerIndex);
            }
            if (player.money < cost) {
                await handleBankruptcy(currentPlayerIndex, null);
                return;
            }
        }
        player.money -= cost;
        moneyChanged = true;
    }

    if (moneyChanged) {
        updatePlayersUI();
        saveGame();
    }

    if (card.action === "skip") {
        player.isSkipped = true;
        saveGame();
    } else if (card.action === "jail") {
        await sendToJail(currentPlayerIndex);
    } else if (card.action === "jump") {
        await jumpToSpace(currentPlayerIndex, card.target, true);
    }
}

async function handleSpaceAction(playerIndex, position) {
    const player = players[playerIndex];
    if (!player || player.isBankrupt || player.seatReleased) return;

    if ([3, 13, 18, 28, 38].includes(position)) {
        await drawCard();
        return;
    }

    if (position === 20) {
        await sendToJail(playerIndex);
        return;
    }

    const space = boardSpaces[position];
    if (!space) return;

    if (space.owner === null) {
        if (isOnline && playerIndex !== myPlayerId) return;

        if (player.money >= space.price) {
            const wantsToBuy = await showGameConfirm(
                "Proprietà Disponibile! 🏛️",
                `${player.name}, vuoi acquistare ${space.name} per ${space.price} €?\n(Se rifiuti, andrà all'ASTA)`,
                "🏷️",
                `Compra (${space.price} €)`,
                "Manda all'Asta"
            );

            if (wantsToBuy) {
                if (isOnline && typeof executeAtomicPropertyPurchase === 'function') {
                    await executeAtomicPropertyPurchase(playerIndex, position);
                } else {
                    player.money -= space.price;
                    space.owner = playerIndex;
                    addGameLog(`🏷️ ${player.name} acquista ${space.name} per ${space.price} €.`);
                    updatePlayersUI();
                    updateSpaceVisuals(position);
                    saveGame();
                }
                await showGameAlert("Acquisto Completato!", `Hai acquistato ${space.name} per ${space.price} €.`, "🎉");
            } else {
                addGameLog(`🔨 ${player.name} rifiuta ${space.name}: parte l'asta!`);
                await startAuction(position);
            }
        } else {
            addGameLog(`🔨 ${player.name} non ha fondi per ${space.name}: parte l'asta!`);
            await showGameAlert("Fondi Insufficienti", `${space.name} costa ${space.price} €, ma hai solo ${player.money} €. Si va all'ASTA!`, "🔨");
            await startAuction(position);
        }
    } else if (space.owner !== playerIndex) {
        const rentAmount = calculateRent(position);
        if (rentAmount > 0) {
            const owner = players[space.owner];
            if (player.money < rentAmount) {
                if (!isOnline || playerIndex === myPlayerId) {
                    await showGameAlert("🚨 DEFAULT!", `${player.name} non può pagare ${rentAmount} € a ${owner.name}! Gestisci le tue proprietà per racimolare denaro.`, "⚠️");
                    await manageProperties(playerIndex);
                }
                if (player.money < rentAmount) {
                    await handleBankruptcy(playerIndex, space.owner);
                } else {
                    await transferRentPayment(playerIndex, space.owner, rentAmount, space.name);
                    await showGameAlert("Affitto Pagato", `Casella di ${owner.name}! ${player.name} paga ${rentAmount} €.`, "💸");
                }
            } else {
                await transferRentPayment(playerIndex, space.owner, rentAmount, space.name);
                await showGameAlert("Affitto Pagato", `Casella di ${owner.name}! ${player.name} paga ${rentAmount} €.`, "💸");
            }
        } else {
            addGameLog(`🔒 ${player.name} passa su ${space.name} (ipotecata): nessun affitto.`);
            await showGameAlert("Proprietà Ipotecata", `Casella di ${players[space.owner].name}, ma è IPOTECATA. Non paghi nulla!`, "🔒");
        }
    } else {
        if (isOnline && playerIndex !== myPlayerId) return;

        if (space.type === "property") {
            if (!ownsColorSet(playerIndex, space.group)) {
                await showGameAlert("Set Incompleto", `Non puoi costruire finché non possiedi tutti i terreni del gruppo ${space.group.toUpperCase()}!`, "🏗️");
                return;
            }
            if (!canBuildUniformly(space.group, space.houses)) {
                await showGameAlert("Costruzione non uniforme", "Pareggia prima le case sugli altri terreni dello stesso colore!", "⚖️");
                return;
            }
            if (space.houses < 5) {
                const houseLabel = space.houses === 4 ? "un ALBERGO 🏨" : `la casa numero ${space.houses + 1} 🏠`;
                if (player.money >= space.housePrice) {
                    const wantsToBuild = await showGameConfirm(
                        "Edificazione 🏠",
                        `Vuoi costruire ${houseLabel} su ${space.name} per ${space.housePrice} €?`,
                        "🏗️",
                        `Costruisci (${space.housePrice} €)`,
                        "Non ora"
                    );
                    if (wantsToBuild) {
                        await buildHouseOnSpace(playerIndex, position);
                    }
                } else {
                    await showGameAlert("Fondi Insufficienti", `Ti servono ${space.housePrice} € per costruire su ${space.name}.`, "💸");
                }
            } else {
                await showGameAlert("Livello Massimo", `Hai già un Albergo su ${space.name}!`, "🏨");
            }
        }
    }
}

async function buildHouseOnSpace(playerIndex, position) {
    const player = players[playerIndex];
    const space = boardSpaces[position];
    if (!space || space.type !== "property" || space.houses >= 5) return;
    if (player.money < space.housePrice) return;

    player.money -= space.housePrice;
    space.houses++;
    const label = space.houses === 5 ? "un Albergo 🏨" : `la casa #${space.houses} 🏠`;
    addGameLog(`🏗️ ${player.name} costruisce ${label} su ${space.name}.`);
    updatePlayersUI();
    updateSpaceVisuals(position);
    saveGame();
}

async function transferRentPayment(payerIndex, ownerIndex, amount, spaceName) {
    const payer = players[payerIndex];
    const owner = players[ownerIndex];
    payer.money -= amount;
    owner.money += amount;
    addGameLog(`💸 ${payer.name} paga ${amount} € di affitto a ${owner.name} (${spaceName}).`);
    updatePlayersUI();
    saveGame();
}

async function sendToJail(playerIndex) {
    const player = players[playerIndex];
    if (!player) return;

    player.position = 30;
    player.inJail = true;
    player.jailTurns = 0;
    player.consecutiveDoubles = 0;
    diceRolled = true;
    setTurnButtons(false);
    addGameLog(`🚓 ${player.name} finisce in PRIGIONE!`);
    updateBoardTokens();
    updatePlayersUI();
    saveGame();
    await showGameAlert("In Prigione! 🚨", `${player.name} commette un'infrazione e va dritto in PRIGIONE!`, "🚓");
}

function changeMoney(playerIndex, amount) {
    const player = players[playerIndex];
    if (!player) return;
    player.money += amount;
    updatePlayersUI();
    saveGame();
}
