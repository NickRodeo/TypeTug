// Thin wrapper around the browser WebSocket: JSON in, JSON out.
export class Socket {
  constructor(token, onMessage, onClose) {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    this.ws = new WebSocket(`${scheme}://${location.host}/ws?token=${encodeURIComponent(token)}`);
    this.ws.onmessage = (event) => onMessage(JSON.parse(event.data));
    this.ws.onclose = onClose;   // receives the close event, whose code says why (4401 = not logged in)
  }

  send(type, data = {}) {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, ...data }));
    }
  }

  close() {
    this.ws.onclose = null;
    this.ws.close();
  }
}
