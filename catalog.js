// Ассортимент и настройки. Цены ДЕМОНСТРАЦИОННЫЕ (в сумах): замените на свои перед запуском.
(function (root) {
  const CATALOG = {
    shopName: 'LevelUp Donat',
    games: [
      { id: 'pubg', title: '🔫 PUBG Mobile', unit: 'UC', idLabel: 'Player ID (только цифры)', idLabelUz: 'Player ID (faqat raqamlar)', idType: 'digits',
        packs: [[60, 13000], [325, 62000], [660, 120000], [1800, 300000], [3850, 590000]] },
      { id: 'ff', title: '🔥 Free Fire', unit: 'алмазов', unitUz: 'almaz', idLabelUz: 'Player ID (faqat raqamlar)', idLabel: 'Player ID (только цифры)', idType: 'digits', short: '💎',
        packs: [[100, 13000], [310, 38000], [520, 62000], [1060, 122000], [2180, 245000]] },
      { id: 'mlbb', title: '⚔️ Mobile Legends', unit: 'алмазов', unitUz: 'almaz', idLabelUz: 'ID va Zone ID, masalan 12345678 1234', idLabel: 'ID и Zone ID, например 12345678 1234', idType: 'idzone', short: '💎',
        packs: [[86, 19000], [172, 37000], [257, 54000], [706, 143000], [2195, 430000]] },
      { id: 'brawl', title: '💥 Brawl Stars', unit: 'гемов', unitUz: 'gem', idLabel: 'тег игрока, например #2PP0Y8', idLabelUz: 'o‘yinchi tegi, masalan #2PP0Y8', idType: 'tag', short: '💎',
        packs: [[30, 26000], [80, 62000], [170, 122000], [360, 245000], [950, 600000]] },
      { id: 'roblox', title: '🟥 Roblox', unit: 'Robux', idLabel: 'ник в Roblox', idLabelUz: 'Roblox nikingiz', idType: 'nick', short: 'R$',
        packs: [[80, 13000], [400, 62000], [800, 120000], [1700, 250000], [4500, 610000]] },
      { id: 'stars', title: '⭐ Telegram Stars', unit: 'Stars', idLabel: '@username получателя', idLabelUz: 'qabul qiluvchining @username manzili', idType: 'username', short: '⭐',
        packs: [[50, 13000], [100, 25000], [250, 61000], [500, 120000], [1000, 237000]] }
    ],
    // Уровни: сколько всего куплено -> какой кэшбэк баллами (1 балл = 1 сум скидки)
    levels: [
      { name: 'Новичок', nameUz: 'Yangi o‘yinchi', from: 0, cashback: 0.01 },
      { name: 'Воин', nameUz: 'Jangchi', from: 300000, cashback: 0.02 },
      { name: 'Легенда', nameUz: 'Afsona', from: 1500000, cashback: 0.03 }
    ],
    maxPointsShare: 0.2,   // баллами можно оплатить не больше 20% заказа
    referralBonus: 3000,   // пригласившему за первый выполненный заказ друга
    topup: { min: 5000, max: 5000000, presets: [20000, 50000, 100000, 200000] } // пополнение кошелька
  };
  if (typeof module !== 'undefined') module.exports = CATALOG;
  else root.CATALOG = CATALOG;
})(this);
