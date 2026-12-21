document.addEventListener('DOMContentLoaded', () => {
    const db = window.db;

    // --- CONFIGURAZIONE COLLEZIONE (temporanea: stessa di Agrigentopoly, da spostare in futuro) ---
    const QUIZTIME_COLLECTION = 'games';

    // --- DOMANDE PREDEFINITE ---
    const DEFAULT_QUESTIONS = [
        {
            question: "Qual è il pianeta più grande del Sistema Solare?",
            options: ["Marte", "Giove", "Saturno", "Nettuno"],
            correct: 1
        },
        {
            question: "In quale anno è caduto il Muro di Berlino?",
            options: ["1985", "1989", "1991", "1979"],
            correct: 1
        },
        {
            question: "Chi ha dipinto la 'Notte Stellata'?",
            options: ["Pablo Picasso", "Claude Monet", "Vincent van Gogh", "Leonardo da Vinci"],
            correct: 2
        },
        {
            question: "Qual è il simbolo chimico dell'Oro?",
            options: ["Ag", "Or", "Au", "Fe"],
            correct: 2
        },
        {
            question: "Quanti stati membri fanno parte dell'Unione Europea?",
            options: ["25", "27", "28", "30"],
            correct: 1
        }
    ];

    // --- STATO LOCALE ---
    let currentUser = "";
    let currentRoomCode = "";
    let isHost = false;
    let activeTab = "default";
    let unsubscribeRoom = null;
    let localQuestionIndex = -1;
    let hasAnsweredCurrent = false;

    // --- ELEMENTI DOM ---
    const screens = {
        login: document.getElementById('screen-login'),
        create: document.getElementById('screen-create'),
        lobby: document.getElementById('screen-lobby'),
        game: document.getElementById('screen-game'),
        results: document.getElementById('screen-results')
    };

    const showScreen = (name) => {
        Object.values(screens).forEach(s => s.classList.add('hidden'));
        screens[name].classList.remove('hidden');
    };

    const generateRoomCode = () => {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let code = 'Q';
        for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
        return code;
    };

    // --- 1. NAVIGAZIONE SCHERMATA LOGIN ---
    document.getElementById('btn-go-create').addEventListener('click', () => {
        const name = document.getElementById('username-input').value.trim();
        if (!name) return alert("Inserisci un nome utente per continuare!");
        currentUser = name;
        showScreen('create');
    });

    document.getElementById('btn-back-login').addEventListener('click', () => showScreen('login'));

    // --- 2. TABS DOMANDE ---
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            activeTab = btn.dataset.tab;
            document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
            document.getElementById(`tab-${activeTab}`).classList.remove('hidden');
        });
    });

    // Editor manuale domande
    const manualList = document.getElementById('manual-questions-list');
    const addManualQuestion = () => {
        const idx = manualList.children.length + 1;
        const div = document.createElement('div');
        div.className = 'manual-q-item';
        div.innerHTML = `
            <input type="text" class="mq-text" placeholder="Domanda ${idx}...">
            <div class="manual-q-options">
                <input type="text" class="mq-opt0" placeholder="Opzione 1">
                <input type="text" class="mq-opt1" placeholder="Opzione 2">
                <input type="text" class="mq-opt2" placeholder="Opzione 3">
                <input type="text" class="mq-opt3" placeholder="Opzione 4">
            </div>
            <select class="mq-correct">
                <option value="0">Risposta corretta: Opzione 1</option>
                <option value="1">Risposta corretta: Opzione 2</option>
                <option value="2">Risposta corretta: Opzione 3</option>
                <option value="3">Risposta corretta: Opzione 4</option>
            </select>
        `;
        manualList.appendChild(div);
    };
    addManualQuestion(); // Una domanda iniziale
    document.getElementById('btn-add-question').addEventListener('click', addManualQuestion);

    // --- 3. CREAZIONE STANZA ---
    document.getElementById('btn-create-room').addEventListener('click', async () => {
        if (!db) return alert("Errore: Firebase Firestore non disponibile.");

        const mode = document.querySelector('input[name="game-mode"]:checked').value;
        let questions = [];

        if (activeTab === 'default') {
            questions = DEFAULT_QUESTIONS;
        } else if (activeTab === 'manual') {
            const items = document.querySelectorAll('.manual-q-item');
            for (const item of items) {
                const qText = item.querySelector('.mq-text').value.trim();
                const opts = [
                    item.querySelector('.mq-opt0').value.trim(),
                    item.querySelector('.mq-opt1').value.trim(),
                    item.querySelector('.mq-opt2').value.trim(),
                    item.querySelector('.mq-opt3').value.trim()
                ];
                const correct = parseInt(item.querySelector('.mq-correct').value, 10);
                if (!qText || opts.some(o => !o)) {
                    return alert("Compila tutti i campi per ogni domanda inserita!");
                }
                questions.push({ question: qText, options: opts, correct });
            }
            if (!questions.length) return alert("Inserisci almeno una domanda.");
        } else if (activeTab === 'json') {
            try {
                const parsed = JSON.parse(document.getElementById('json-input').value.trim());
                if (!Array.isArray(parsed) || parsed.length === 0) throw new Error();
                for (const q of parsed) {
                    if (!q.question || !Array.isArray(q.options) || q.options.length < 2 || typeof q.correct !== 'number') {
                        throw new Error();
                    }
                }
                questions = parsed;
            } catch (e) {
                return alert("JSON non valido! Assicurati che sia un array di oggetti con 'question', 'options' e 'correct' (numero).");
            }
        }

        currentRoomCode = generateRoomCode();
        isHost = true;

        const roomData = {
            game: 'quiztime',
            host: currentUser,
            mode: mode,
            status: 'lobby', // 'lobby' | 'playing' | 'finished'
            questions: questions,
            currentQuestionIndex: 0,
            buzzedBy: null,
            roundAnswers: {},
            players: {
                [currentUser]: { score: 0, joinedAt: Date.now() }
            }
        };

        await db.collection(QUIZTIME_COLLECTION).doc(currentRoomCode).set(roomData);
        listenToRoom(currentRoomCode);
    });

    // --- 4. ENTRA IN STANZA ---
    document.getElementById('btn-join-room').addEventListener('click', async () => {
        if (!db) return alert("Errore: Firebase Firestore non disponibile.");

        const name = document.getElementById('username-input').value.trim();
        const code = document.getElementById('join-code-input').value.trim().toUpperCase();
        if (!name) return alert("Inserisci prima il tuo nome utente!");
        if (!code) return alert("Inserisci il codice della stanza!");

        const roomRef = db.collection(QUIZTIME_COLLECTION).doc(code);
        const snap = await roomRef.get();
        if (!snap.exists) return alert("Stanza non trovata! Controlla il codice.");

        const roomData = snap.data();
        if (roomData.game && roomData.game !== 'quiztime') {
            return alert("Questo codice appartiene a un altro gioco, non a QuizTime!");
        }

        currentUser = name;
        currentRoomCode = code;
        isHost = (roomData.host === currentUser);

        await roomRef.update({
            [`players.${currentUser}`]: { score: 0, joinedAt: Date.now() }
        });

        listenToRoom(code);
    });

    // --- 5. SINCRONIZZAZIONE IN TEMPO REALE ---
    function listenToRoom(code) {
        if (unsubscribeRoom) unsubscribeRoom();

        document.getElementById('room-badge').classList.remove('hidden');
        document.getElementById('display-room-code').textContent = code;

        const roomRef = db.collection(QUIZTIME_COLLECTION).doc(code);
        unsubscribeRoom = roomRef.onSnapshot(snap => {
            if (!snap.exists) return;
            const data = snap.data();
            if (data.game && data.game !== 'quiztime') return;

            if (data.status === 'lobby') {
                showScreen('lobby');
                document.getElementById('lobby-code').textContent = code;
                document.getElementById('lobby-mode').textContent = data.mode === 'speed' ? '⚡ Speed (Prenotazione)' : '🧠 Normal (Tutti rispondono)';

                const playersList = document.getElementById('players-list');
                const names = Object.keys(data.players || {});
                document.getElementById('player-count').textContent = names.length;
                playersList.innerHTML = names.map(p => `<li>${p} ${p === data.host ? '👑' : ''}</li>`).join('');

                if (isHost) {
                    document.getElementById('host-controls').classList.remove('hidden');
                    document.getElementById('guest-waiting-msg').classList.add('hidden');
                } else {
                    document.getElementById('host-controls').classList.add('hidden');
                    document.getElementById('guest-waiting-msg').classList.remove('hidden');
                }
            } else if (data.status === 'playing') {
                renderGameScreen(data, roomRef);
            } else if (data.status === 'finished') {
                renderResultsScreen(data);
            }
        });
    }

    // --- 6. AVVIO PARTITA (HOST) ---
    document.getElementById('btn-start-game').addEventListener('click', () => {
        db.collection(QUIZTIME_COLLECTION).doc(currentRoomCode).update({
            status: 'playing',
            currentQuestionIndex: 0,
            buzzedBy: null,
            roundAnswers: {}
        });
    });

    // --- 7. CLASSIFICA LIVE ---
    function getSortedPlayers(playersObj) {
        return Object.entries(playersObj || {}).sort((a, b) => {
            const scoreDiff = (b[1]?.score || 0) - (a[1]?.score || 0);
            if (scoreDiff !== 0) return scoreDiff;
            return (a[1]?.joinedAt || 0) - (b[1]?.joinedAt || 0);
        });
    }

    function renderLiveLeaderboard(data) {
        const list = document.getElementById('live-leaderboard-list');
        if (!list) return;

        const sorted = getSortedPlayers(data.players);
        const answers = data.roundAnswers || {};

        list.innerHTML = sorted.map(([name, info], i) => {
            const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
            const answeredBadge = answers[name] !== undefined ? ' ✓' : '';
            const meClass = name === currentUser ? ' class="is-me"' : '';
            return `<li${meClass}><span>${medal} ${name}${answeredBadge}</span><span>${info.score || 0} pt</span></li>`;
        }).join('');
    }

    // --- 8. GESTIONE SCHERMATA DI GIOCO ---
    function renderGameScreen(data, roomRef) {
        showScreen('game');

        const qIdx = data.currentQuestionIndex;
        const q = data.questions[qIdx];
        const isSpeed = data.mode === 'speed';

        if (qIdx !== localQuestionIndex) {
            localQuestionIndex = qIdx;
            hasAnsweredCurrent = false;
            document.getElementById('round-feedback').classList.add('hidden');
        }

        document.getElementById('question-counter').textContent = `Domanda ${qIdx + 1} / ${data.questions.length}`;
        document.getElementById('game-mode-indicator').textContent = isSpeed ? '⚡ Speed' : '🧠 Normal';
        document.getElementById('question-text').textContent = q.question;

        const buzzerContainer = document.getElementById('buzzer-container');
        const btnBuzz = document.getElementById('btn-buzz');
        const buzzerStatus = document.getElementById('buzzer-status');
        const optionsGrid = document.getElementById('options-grid');

        if (isSpeed) {
            buzzerContainer.classList.remove('hidden');
            if (!data.buzzedBy) {
                btnBuzz.disabled = false;
                buzzerStatus.textContent = "Premi il bottone per primo per rispondere!";
            } else {
                btnBuzz.disabled = true;
                buzzerStatus.textContent = data.buzzedBy === currentUser
                    ? "🎯 Ti sei prenotato! Scegli la risposta!"
                    : `⏳ ${data.buzzedBy} si è prenotato per primo!`;
            }
        } else {
            buzzerContainer.classList.add('hidden');
        }

        // Genera opzioni di risposta
        optionsGrid.innerHTML = '';
        q.options.forEach((optText, idx) => {
            const btn = document.createElement('button');
            btn.className = 'option-btn';
            btn.textContent = optText;

            const canAnswerSpeed = isSpeed && data.buzzedBy === currentUser && !hasAnsweredCurrent;
            const canAnswerNormal = !isSpeed && !hasAnsweredCurrent;
            btn.disabled = !(canAnswerSpeed || canAnswerNormal);

            // Mostra stato se ho già risposto in Normal o se la domanda speed è chiusa
            if (hasAnsweredCurrent && idx === q.correct) btn.classList.add('correct');
            if (data.roundAnswers && data.roundAnswers[currentUser] !== undefined) {
                const myChoice = data.roundAnswers[currentUser];
                if (idx === myChoice && idx !== q.correct) btn.classList.add('wrong');
                if (idx === q.correct) btn.classList.add('correct');
            }

            btn.addEventListener('click', () => submitAnswer(idx, q.correct, data, roomRef));
            optionsGrid.appendChild(btn);
        });

        // Prenotazione Speed con transazione atomica
        btnBuzz.onclick = async () => {
            await db.runTransaction(async (t) => {
                const doc = await t.get(roomRef);
                if (!doc.data().buzzedBy) {
                    t.update(roomRef, { buzzedBy: currentUser });
                }
            });
        };

        // Feedback round
        const feedback = document.getElementById('round-feedback');
        const answersCount = Object.keys(data.roundAnswers || {}).length;
        const playersCount = Object.keys(data.players || {}).length;

        if (isSpeed && answersCount > 0) {
            const winnerName = Object.keys(data.roundAnswers)[0];
            const isCorrect = data.roundAnswers[winnerName] === q.correct;
            feedback.classList.remove('hidden');
            feedback.textContent = isCorrect
                ? `✅ ${winnerName} ha risposto correttamente! (+10 punti)`
                : `❌ ${winnerName} ha sbagliato! La risposta giusta era: "${q.options[q.correct]}"`;
        } else if (!isSpeed && hasAnsweredCurrent) {
            feedback.classList.remove('hidden');
            feedback.textContent = `Risposte ricevute: ${answersCount} / ${playersCount}`;
        }

        // Controllo Host per passare alla prossima domanda
        const hostNext = document.getElementById('host-next-container');
        if (isHost) {
            hostNext.classList.remove('hidden');
            document.getElementById('btn-next-question').textContent =
                qIdx + 1 >= data.questions.length ? '🏆 Vedi Classifica' : 'Prossima Domanda ➡';
        } else {
            hostNext.classList.add('hidden');
        }

        // Aggiorna classifica in tempo reale
        renderLiveLeaderboard(data);
    }

    async function submitAnswer(selectedIdx, correctIdx, data, roomRef) {
        if (hasAnsweredCurrent) return;
        hasAnsweredCurrent = true;

        const isCorrect = selectedIdx === correctIdx;
        const currentScore = (data.players[currentUser]?.score || 0);
        const newScore = isCorrect ? currentScore + 10 : currentScore;

        await roomRef.update({
            [`roundAnswers.${currentUser}`]: selectedIdx,
            [`players.${currentUser}.score`]: newScore
        });
    }

    document.getElementById('btn-next-question').addEventListener('click', async () => {
        const roomRef = db.collection(QUIZTIME_COLLECTION).doc(currentRoomCode);
        const snap = await roomRef.get();
        const data = snap.data();

        if (data.currentQuestionIndex + 1 >= data.questions.length) {
            await roomRef.update({ status: 'finished' });
        } else {
            await roomRef.update({
                currentQuestionIndex: data.currentQuestionIndex + 1,
                buzzedBy: null,
                roundAnswers: {}
            });
        }
    });

    // --- 9. CLASSIFICA FINALE ---
    function renderResultsScreen(data) {
        showScreen('results');
        const list = document.getElementById('leaderboard-list');
        const sorted = getSortedPlayers(data.players);

        list.innerHTML = sorted.map(([name, info], i) => {
            const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
            const meClass = name === currentUser ? ' class="is-me"' : '';
            return `<li${meClass}><span>${medal} ${name}</span><span>${info.score || 0} pt</span></li>`;
        }).join('');
    }
});
