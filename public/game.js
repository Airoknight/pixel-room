const socket = io();

// Canvas Setup
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

canvas.width = window.innerWidth;
canvas.height = window.innerHeight;

// Game State
let myId = null;
let roomCode = null;
let players = {};
let messages = []; // { id, text, time }

// WebRTC State
const peers = {}; // id -> SimplePeer instance
let localStream = null;

// UI Elements
const menuScreen = document.getElementById('menu-screen');
const gameUi = document.getElementById('game-ui');
const createBtn = document.getElementById('create-btn');
const joinBtn = document.getElementById('join-btn');
const joinInput = document.getElementById('join-code');
const displayRoomCode = document.getElementById('display-room-code');
const chatInput = document.getElementById('chat-input');
const micBtn = document.getElementById('mic-btn');

// --- EVENT LISTENERS ---

createBtn.addEventListener('click', () => {
    socket.emit('create_room');
});

joinBtn.addEventListener('click', () => {
    const code = joinInput.value.trim().toUpperCase();
    if (code) socket.emit('join_room', code);
});

chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        const text = chatInput.value.trim();
        if (text) {
            socket.emit('chat_message', { roomCode, message: text });
            chatInput.value = '';
        }
    }
});

micBtn.addEventListener('click', () => {
    toggleMic();
});

async function toggleMic() {
    if (!localStream) {
        try {
            localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            micBtn.innerText = "MIC ON";
            micBtn.style.background = "#5e9eff"; // Blue

            // Add stream to all existing peers
            for (let id in peers) {
                const p = peers[id];
                // simple-peer addStream is straightforward
                // Check if destroyed?
                if (!p.destroyed) {
                    p.addStream(localStream);
                }
            }
        } catch (err) {
            console.error('Mic access denied', err);
            micBtn.innerText = "NO MIC";
        }
    } else {
        // Toggle Mute
        const enabled = localStream.getAudioTracks()[0].enabled;
        if (enabled) {
            localStream.getAudioTracks()[0].enabled = false;
            micBtn.innerText = "MIC MUTED";
            micBtn.style.background = "#555";
        } else {
            localStream.getAudioTracks()[0].enabled = true;
            micBtn.innerText = "MIC ON";
            micBtn.style.background = "#5e9eff";
        }
    }
}

// --- SOCKET EVENTS ---

socket.on('room_created', (data) => {
    startGame(data);
});

socket.on('room_joined', (data) => {
    startGame(data);
});

socket.on('update_players', (serverPlayers) => {
    players = serverPlayers;
});

socket.on('player_moved', (data) => {
    if (players[data.id]) {
        players[data.id].x = data.x;
        players[data.id].y = data.y;
        players[data.id].state = data.state;
        players[data.id].direction = data.direction;
    }
});

socket.on('player_left', (id) => {
    delete players[id];
    if (peers[id]) {
        peers[id].destroy();
        delete peers[id];
    }
    // Remove audio element if exists
    const audio = document.getElementById(`audio-${id}`);
    if (audio) audio.remove();
});

socket.on('chat_broadcast', (data) => {
    messages.push({
        id: data.id,
        text: data.message,
        time: Date.now()
    });
});

socket.on('error', (msg) => {
    alert(msg);
});

// WebRTC Signaling Events
socket.on('player_emote', (data) => {
    if (players[data.id]) {
        players[data.id].emote = data.type;
        players[data.id].emoteTime = Date.now();
        // Clear emote after 3 seconds
        setTimeout(() => {
            if (players[data.id]) players[data.id].emote = null;
        }, 3000);
    }
});

socket.on('player_joined', (id) => {
    // A new player joined. I am an existing player. I initiate connection.
    createPeer(id, true);
});

socket.on('signal', (data) => {
    const senderId = data.sender;
    if (peers[senderId]) {
        peers[senderId].signal(data.signal);
    } else {
        // I am the new player (or I missed the start), receiving a signal.
        // Create non-initiator peer
        createPeer(senderId, false);
        peers[senderId].signal(data.signal);
    }
});


// --- GAME LOGIC ---

function startGame(data) {
    myId = data.playerId;
    roomCode = data.roomCode;

    menuScreen.classList.add('hidden');
    gameUi.classList.remove('hidden');
    displayRoomCode.innerText = roomCode;

    requestAnimationFrame(gameLoop);
}

function createPeer(targetId, initiator) {
    if (peers[targetId]) return;

    const p = new SimplePeer({
        initiator: initiator,
        stream: localStream || undefined, // If null, no stream initially.
        trickle: false
    });

    p.on('signal', (signal) => {
        socket.emit('signal', {
            target: targetId,
            signal: signal,
            roomCode: roomCode // Not strictly needed if using socket.id routing but good context
        });
    });

    p.on('stream', (stream) => {
        // Received audio stream
        let audio = document.getElementById(`audio-${targetId}`);
        if (!audio) {
            audio = document.createElement('audio');
            audio.id = `audio-${targetId}`;
            audio.autoplay = true;
            document.body.appendChild(audio);
        }
        audio.srcObject = stream;
    });

    p.on('error', (err) => console.error('peer error', err));

    peers[targetId] = p;
}

// Input Handling
const keys = { w: false, a: false, s: false, d: false };
window.addEventListener('keydown', (e) => {
    if (document.activeElement === chatInput) return;

    // Emote Keys (1, 2, 3)
    if (e.key === '1') socket.emit('emote', { roomCode, type: '❤️' });
    if (e.key === '2') socket.emit('emote', { roomCode, type: '😂' });
    if (e.key === '3') socket.emit('emote', { roomCode, type: '👋' });

    if (keys.hasOwnProperty(e.key.toLowerCase())) keys[e.key.toLowerCase()] = true;
});
window.addEventListener('keyup', (e) => {
    if (keys.hasOwnProperty(e.key.toLowerCase())) keys[e.key.toLowerCase()] = false;
});

function moveLocalPlayer() {
    if (!myId || !players[myId]) return;

    const p = players[myId];
    // Init local state if missing
    if (!p.state) p.state = 'idle';
    if (!p.direction) p.direction = 1; // 1 right, -1 left

    const speed = 5;
    let dx = 0;
    let dy = 0;

    if (keys.w) dy -= speed;
    if (keys.s) dy += speed;
    if (keys.a) { dx -= speed; p.direction = -1; }
    if (keys.d) { dx += speed; p.direction = 1; }

    // Update State
    if (dx !== 0 || dy !== 0) {
        p.state = 'run';
    } else {
        p.state = 'idle';
    }

    if (dx === 0 && dy === 0) {
        socket.emit('move', { roomCode, x: p.x, y: p.y, state: 'idle', direction: p.direction });
        return;
    }

    let newX = p.x + dx;
    let newY = p.y + dy;

    const STAGE_Y_LIMIT = 280;

    if (p.role === 'host') {
        if (newY > STAGE_Y_LIMIT) newY = STAGE_Y_LIMIT;
        if (newY < 50) newY = 50;
    } else {
        // Audience restricted to Ground (Lower area)
        if (newY < STAGE_Y_LIMIT) newY = STAGE_Y_LIMIT;
    }

    if (newX < 20) newX = 20;
    if (newX > canvas.width - 20) newX = canvas.width - 20;

    p.x = newX;
    p.y = newY;

    socket.emit('move', { roomCode, x: newX, y: newY, state: 'run', direction: p.direction });
}

function drawBackground() {
    ctx.fillStyle = '#4a3b2a';
    ctx.fillRect(0, 0, canvas.width, 300);

    ctx.strokeStyle = '#3e3124';
    ctx.lineWidth = 2;
    for (let i = 0; i < canvas.width; i += 40) {
        ctx.beginPath();
        ctx.moveTo(i, 0); ctx.lineTo(i, 300);
        ctx.stroke();
    }

    ctx.fillStyle = '#6ab04c';
    ctx.fillRect(0, 300, canvas.width, canvas.height - 300);

    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(0, 300, canvas.width, 20);
}

function drawPlayer(p) {
    ctx.save();

    // Animation Frame Logic (Global timer for sync)
    const frame = Math.floor(Date.now() / 200) % 2; // 2 frames for now

    // Position with offset for "Jump" or "Bob"
    let drawY = p.y;
    if (p.state === 'idle') {
        drawY += (Math.floor(Date.now() / 500) % 2) * 2; // Bob up/down 2px
    }

    // Draw Sprite (Placeholder Rect with changes)
    const size = p.role === 'host' ? 60 : 40;

    ctx.translate(p.x, drawY);
    // Flip if direction is left
    if (p.direction === -1) {
        ctx.scale(-1, 1);
    }

    ctx.fillStyle = p.color || 'white';
    ctx.fillRect(-size / 2, -size, size, size);

    // Eyes
    ctx.fillStyle = 'black';
    ctx.fillRect(5, -size + 10, 4, 4);
    ctx.fillRect(15, -size + 10, 4, 4);

    // Legs (change based on run state)
    if (p.state === 'run') {
        ctx.fillStyle = p.color;
        if (frame === 0) {
            ctx.fillRect(-size / 2, 0, 10, 10); // Left leg down
        } else {
            ctx.fillRect(size / 2 - 10, 0, 10, 10); // Right leg down
        }
    }

    ctx.restore(); // Restore context for text/emotes (don't want them flipped)

    // Name
    ctx.fillStyle = 'white';
    ctx.font = '10px "Press Start 2P"';
    ctx.textAlign = 'center';
    ctx.fillText(p.name, p.x, p.y - size - 10);

    // Emote
    if (p.emote) {
        ctx.font = '24px serif';
        ctx.fillText(p.emote, p.x, p.y - size - 30);
    }
}

function drawChatBubbles() {
    const now = Date.now();
    messages = messages.filter(m => now - m.time < 5000);

    messages.forEach(m => {
        const p = players[m.id];
        if (p) {
            ctx.fillStyle = 'white';
            ctx.strokeStyle = 'black';
            ctx.lineWidth = 2;

            const fontSize = 12;
            ctx.font = `${fontSize}px "Press Start 2P"`;
            const textWidth = ctx.measureText(m.text).width;
            const padding = 10;

            const bx = p.x - textWidth / 2 - padding;
            const by = p.y - 80;
            const bw = textWidth + padding * 2;
            const bh = 30;

            ctx.fillRect(bx, by, bw, bh);
            ctx.strokeRect(bx, by, bw, bh);

            ctx.fillStyle = 'black';
            ctx.fillText(m.text, p.x, by + 20);
        }
    });
}

function gameLoop() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    drawBackground();
    moveLocalPlayer();

    const sortedPlayers = Object.values(players).sort((a, b) => a.y - b.y);
    sortedPlayers.forEach(p => drawPlayer(p));

    drawChatBubbles();

    requestAnimationFrame(gameLoop);
}
