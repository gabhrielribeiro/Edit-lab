const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const publicDir = path.join(__dirname, 'public');
const rooms = new Map();

app.use(express.static(publicDir, { index: false }));

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/socket.io')) {
    return next();
  }

  res.sendFile(path.join(publicDir, 'index.html'));
});

io.on('connection', (socket) => {
  socket.on('join-room', ({ roomId, name }) => {
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.name = name || 'Visitante';

    const roomState = rooms.get(roomId) || { html: '', css: '', js: '', users: [] };
    rooms.set(roomId, roomState);

    if (!roomState.users.includes(socket.data.name)) {
      roomState.users.push(socket.data.name);
    }

    socket.emit('room-state', {
      roomId,
      state: roomState,
      users: roomState.users
    });

    socket.to(roomId).emit('user-joined', { name: socket.data.name });
  });

  socket.on('code-update', ({ roomId, html, css, js }) => {
    const roomState = rooms.get(roomId) || { html: '', css: '', js: '', users: [] };
    roomState.html = html;
    roomState.css = css;
    roomState.js = js;
    rooms.set(roomId, roomState);

    socket.to(roomId).emit('code-update', { html, css, js });
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    const name = socket.data.name;

    if (!roomId || !name) return;

    const roomState = rooms.get(roomId);
    if (!roomState) return;

    roomState.users = roomState.users.filter((user) => user !== name);

    if (roomState.users.length === 0) {
      rooms.delete(roomId);
    } else {
      io.to(roomId).emit('user-left', { name });
    }
  });
});

function startServer() {
  const PORT = process.env.PORT || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Servidor rodando em http://0.0.0.0:${PORT}`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = {
  app,
  server,
  io,
  startServer
};
