// A small app that uses YOUR framework instead of Express.
// Run it:  node example.js   then open http://localhost:3002
import miniExpress from './lib/mini-express.js';

const app = miniExpress();
const notes = [{ id: 1, text: 'Learn Express' }];

// middleware: runs for every request
app.use((req, res, next) => {
  console.log(req.method, req.path, req.query);
  next();
});
app.use(miniExpress.json());

app.get('/', (req, res) => res.send('<h1>Hello from mini-express!</h1>'));
app.get('/notes', (req, res) => res.json(notes));
app.get('/notes/:id', (req, res) => {
  const note = notes.find((n) => n.id === Number(req.params.id));
  if (!note) return res.status(404).json({ error: 'Note not found' });
  res.json(note);
});
app.post('/notes', (req, res) => {
  const note = { id: notes.length + 1, text: req.body?.text };
  notes.push(note);
  res.status(201).json(note);
});
app.get('/boom', () => {
  throw new Error('Something broke');
});

// error handler: 4 parameters
app.use((err, req, res, next) => {
  res.status(err.status ?? 500).json({ error: err.message });
});

app.listen(3002, () => console.log('mini-express running at http://localhost:3002'));
