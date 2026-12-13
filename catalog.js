// Ассортимент и настройки. Цены ДЕМОНСТРАЦИОННЫЕ (в сумах): замените на свои перед запуском.
(function (root) {
  const CATALOG = {
    shopName: 'LevelUp Donat',
    games: [
      { id: 'pubg', title: '🔫 PUBG Mobile', unit: 'UC', idLabel: 'Player ID (только цифры)', idType: 'digits',
        packs: [[60, 13000], [325, 62000], [660, 120000], [1800, 300000], [3850, 590000]] },
      { id: 'ff', title: '🔥 Free Fire', unit: 'алмазов', idLabel: 'Player ID (только цифры)', idType: 'digits', short: '💎',
        packs: [[100, 13000], [310, 38000], [520, 62000], [1060, 122000], [2180, 245000]] },
      { id: 'mlbb', title: '⚔️ Mobile Legends', unit: 'алмазов', idLabel: 'ID и Zone ID, например 12345678 1234', idType: 'idzone', short: '💎',
        packs: [[86, 19000], [172, 37000], [257, 54000], [706, 143000], [2195, 430000]] },
      { id: 'stars', title: '⭐ Telegram Stars', unit: 'Stars', idLabel: '@username получателя', idType: 'username', short: '⭐',
        packs: [[50, 13000], [100, 25000], [250, 61000], [500, 120000], [1000, 237000]] }
    ],
    // Уровни: сколько всего куплено -> какой кэшбэк баллами (1 балл = 1 сум скидки)
    levels: [
      { name: 'Новичок', from: 0, cashback: 0.01 },
      { name: 'Воин', from: 300000, cashback: 0.02 },
      { name: 'Легенда', from: 1500000, cashback: 0.03 }
    ],
    maxPointsShare: 0.2,   // баллами можно оплатить не больше 20% заказа
    referralBonus: 3000,   // пригласившему за первый выполненный заказ друга
    topup: { min: 5000, max: 5000000, presets: [20000, 50000, 100000, 200000] } // пополнение кошелька
  };
  if (typeof module !== 'undefined') module.exports = CATALOG;
  else root.CATALOG = CATALOG;
})(this);
