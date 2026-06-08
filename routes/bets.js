const express = require('express');
const { createClient } = require('@supabase/supabase-js');

const router = express.Router();

const createSupabaseClient = (authorization, options = {}) => {
  const {
    SUPABASE_URL,
    SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY
  } = process.env;
  const useServiceRole = options.useServiceRole && SUPABASE_SERVICE_ROLE_KEY;
  const supabaseKey = useServiceRole ? SUPABASE_SERVICE_ROLE_KEY : SUPABASE_ANON_KEY;

  if (!SUPABASE_URL || !supabaseKey) {
    return null;
  }

  const clientOptions = authorization
    ? {
      global: {
        headers: {
          Authorization: authorization
        }
      }
    }
    : undefined;

  return createClient(SUPABASE_URL, supabaseKey, clientOptions);
};

const getSupabaseForRequest = (req, options) => {
  const authorization = req.get('Authorization');

  return createSupabaseClient(authorization, options);
};

const requireSupabase = (req, res, options) => {
  const requestSupabase = getSupabaseForRequest(req, options);

  if (!requestSupabase) {
    res.status(500).json({
      error: 'Supabase environment variables are not configured.'
    });
    return null;
  }

  return requestSupabase;
};

const validStatuses = new Set([
  'pending',
  'accepted',
  'paid',
  'declined',
  'disputed',
  'flaked'
]);

const isInvolvedUser = (bet, userId) => (
  bet.creator_id === userId || bet.opponent_id === userId
);

const canTransitionStatus = (bet, updaterId, nextStatus) => {
  if (bet.status === 'pending') {
    return (
      bet.opponent_id === updaterId
      && ['accepted', 'declined'].includes(nextStatus)
    );
  }

  if (bet.status === 'accepted') {
    return (
      isInvolvedUser(bet, updaterId)
      && ['paid', 'disputed', 'flaked'].includes(nextStatus)
    );
  }

  return false;
};

router.post('/bets', async (req, res) => {
  const { creator_id, opponent_id, amount, description } = req.body;
  const requestSupabase = requireSupabase(req, res, { useServiceRole: true });

  if (!requestSupabase) {
    return;
  }

  if (!creator_id || !Number.isInteger(amount) || !description) {
    return res.status(400).json({
      error: 'creator_id, amount, and description are required. Amount must be an integer.'
    });
  }

  const bet = {
    creator_id,
    amount,
    description
  };

  if (opponent_id) {
    bet.opponent_id = opponent_id;
  }

  const { data, error } = await requestSupabase
    .from('bets')
    .insert(bet)
    .select()
    .single();

  if (error) {
    return res.status(400).json({ error: error.message });
  }

  return res.status(201).json(data);
});

router.get('/bets/:userId', async (req, res) => {
  const { userId } = req.params;
  const requestSupabase = requireSupabase(req, res, { useServiceRole: true });

  if (!requestSupabase) {
    return;
  }

  const { data, error } = await requestSupabase
    .from('bets')
    .select('*')
    .or(`creator_id.eq.${userId},opponent_id.eq.${userId}`)
    .order('created_at', { ascending: false });

  if (error) {
    return res.status(400).json({ error: error.message });
  }

  return res.json(data);
});

router.patch('/bets/:id/status', async (req, res) => {
  const { id } = req.params;
  const { status, updater_id } = req.body;
  const requestSupabase = requireSupabase(req, res);

  if (!requestSupabase) {
    return;
  }

  if (!status || !updater_id) {
    return res.status(400).json({
      error: 'status and updater_id are required.'
    });
  }

  if (!validStatuses.has(status)) {
    return res.status(400).json({
      error: 'Invalid status.'
    });
  }

  const { data: authData, error: authError } = await requestSupabase.auth.getUser();

  if (authError || !authData.user) {
    return res.status(403).json({
      error: 'A valid authenticated Supabase user is required.'
    });
  }

  if (authData.user.id !== updater_id) {
    return res.status(403).json({
      error: 'updater_id must match the authenticated user.'
    });
  }

  const { data: bet, error: fetchError } = await requestSupabase
    .from('bets')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (fetchError) {
    return res.status(400).json({ error: fetchError.message });
  }

  if (!bet) {
    return res.status(404).json({ error: 'Bet not found.' });
  }

  if (!isInvolvedUser(bet, updater_id)) {
    return res.status(403).json({
      error: 'Only the creator or opponent can update this bet.'
    });
  }

  if (!canTransitionStatus(bet, updater_id, status)) {
    return res.status(400).json({
      error: `Cannot transition bet from ${bet.status} to ${status}.`
    });
  }

  const { data: updatedBet, error: updateError } = await requestSupabase
    .from('bets')
    .update({ status })
    .eq('id', id)
    .select()
    .single();

  if (updateError) {
    return res.status(400).json({ error: updateError.message });
  }

  return res.json(updatedBet);
});

module.exports = router;
