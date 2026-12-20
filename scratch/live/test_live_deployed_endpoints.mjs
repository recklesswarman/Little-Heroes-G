// Test live deployed Cloud Run AGY service through Firebase Hosting
const BASE_URL = 'https://little-heroes-quest-8842.web.app';

console.log('Testing live deployed endpoints at:', BASE_URL);

// 1. Health check
try {
  const healthRes = await fetch(`${BASE_URL}/api/rex/health`);
  console.log('Health check status:', healthRes.status);
  const healthData = await healthRes.json();
  console.log('Health check data:', healthData);
} catch (err) {
  console.error('Health check failed:', err.message);
}

// 2. Chat with kid name
try {
  console.log('\nTesting /api/rex/chat with childName="Leo"...');
  const chatRes = await fetch(`${BASE_URL}/api/rex/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: "Hi Rex! I am ready to brush my teeth!",
      heroId: "hero_leo",
      childName: "Leo",
      heroName: "Leo",
      appState: {
        hero: { name: "Leo", points: 150, coins: 50 },
        questProgress: { completedCount: 3 }
      }
    })
  });
  console.log('Chat status:', chatRes.status);
  const chatData = await chatRes.json();
  console.log('Chat response:', JSON.stringify(chatData, null, 2));
} catch (err) {
  console.error('Chat failed:', err.message);
}
