const express = require('express');
const cors = require('cors');
require('dotenv').config();

const betsRouter = require('./routes/bets');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    message: 'PettyCash API is running.'
  });
});

app.use('/api', betsRouter);

app.listen(port, () => {
  console.log(`PettyCash API server is running on port ${port}.`);
});
