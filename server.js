const express = require('express');
const app = express();
const http = require('http');
const server = http.createServer(app);
const { Server } = require("socket.io");
const io = new Server(server);
const path = require('path');

app.use(express.static(path.join(__dirname, 'public')));

const rooms = {};

function generateRoomCode() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

io.on('connection', (socket) => {
    console.log('a user connected', socket.id);

    socket.on('create_room', (data) => {
        const roomCode = generateRoomCode();
        rooms[roomCode] = {
            players: {},
            host: socket.id
        };
        socket.join(roomCode);

        // Host starts on stage
        rooms[roomCode].players[socket.id] = {
            id: socket.id,
            x: 400,
            y: 150, // Stage Y
            role: 'host',
            name: 'KING',
            color: 'red'
        };

        socket.emit('room_created', { roomCode, playerId: socket.id });
        io.to(roomCode).emit('update_players', rooms[roomCode].players);
    });

    socket.on('join_room', (roomCode) => {
        if (rooms[roomCode]) {
            socket.join(roomCode);
            // Audience starts on ground
            rooms[roomCode].players[socket.id] = {
                id: socket.id,
                x: Math.random() * 800,
                y: 400 + Math.random() * 100, // Ground Y
                role: 'audience',
                name: 'Guest ' + Math.floor(Math.random() * 1000),
                color: `hsl(${Math.random() * 360}, 70%, 50%)`
            };
            socket.emit('room_joined', { roomCode, playerId: socket.id });
            socket.to(roomCode).emit('player_joined', socket.id); // Notify others to initiate WebRTC
            io.to(roomCode).emit('update_players', rooms[roomCode].players);
        } else {
            socket.emit('error', 'Room not found');
        }
    });

    socket.on('move', (data) => {
        const { roomCode, x, y, state, direction } = data;
        if (rooms[roomCode] && rooms[roomCode].players[socket.id]) {
            const player = rooms[roomCode].players[socket.id];

            // Server-side validation for stage/ground limits
            // Stage is roughly y < 250, Ground is y > 250
            if (player.role === 'host') {
                if (y > 300) return; // Host restricted to stage
            } else {
                if (y < 300) return; // Audience restricted to ground
            }

            player.x = x;
            player.y = y;
            player.state = state;
            player.direction = direction;
            // Broadcast to others in room (could optimize to not send back to sender, but easier to keep sync)
            socket.to(roomCode).emit('player_moved', { id: socket.id, x, y, state, direction });
        }
    });

    socket.on('chat_message', (data) => {
        const { roomCode, message } = data;
        if (rooms[roomCode]) {
            io.to(roomCode).emit('chat_broadcast', { id: socket.id, message });
        }
    });

    socket.on('emote', (data) => {
        const { roomCode, type } = data;
        if (rooms[roomCode]) {
            io.to(roomCode).emit('player_emote', { id: socket.id, type });
        }
    });

    // WebRTC Signaling
    socket.on('signal', (data) => {
        io.to(data.target).emit('signal', {
            signal: data.signal,
            sender: socket.id
        });
    });

    socket.on('disconnect', () => {
        console.log('user disconnected', socket.id);
        for (const code in rooms) {
            if (rooms[code].players[socket.id]) {
                delete rooms[code].players[socket.id];
                io.to(code).emit('player_left', socket.id);
                // If host leaves, maybe close room or reassign? keeping simple for now.
                if (rooms[code].players.length === 0) {
                    delete rooms[code];
                }
                break;
            }
        }
    });
});

server.listen(3000, () => {
    console.log('listening on *:3000');
});
