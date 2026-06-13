const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { readItems, writeItems, readExchanges, writeExchanges } = require('./storage');

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, 'uploads'));
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, uuidv4() + ext);
  }
});

const upload = multer({ storage });

app.get('/api/items', (req, res) => {
  const { userId } = req.query;
  let items = readItems();

  if (userId) {
    items = items.filter(item => item.ownerId !== userId);
  }

  const publicItems = items.map(item => ({
    id: item.id,
    category: item.category,
    mysteryTags: item.mysteryTags,
    image: item.image,
    createdAt: item.createdAt,
    status: item.status
  }));

  res.json(publicItems);
});

app.get('/api/items/my', (req, res) => {
  const { userId } = req.query;
  if (!userId) {
    return res.status(400).json({ error: '缺少用户ID' });
  }

  const items = readItems();
  const myItems = items.filter(item => item.ownerId === userId);
  res.json(myItems);
});

app.get('/api/items/:id', (req, res) => {
  const { id } = req.params;
  const { userId } = req.query;
  const items = readItems();
  const item = items.find(i => i.id === id);

  if (!item) {
    return res.status(404).json({ error: '物品不存在' });
  }

  const exchanges = readExchanges();
  const relatedExchange = exchanges.find(e =>
    (e.item1Id === id || e.item2Id === id) && e.status === 'completed'
  );

  if (relatedExchange) {
    const otherItemId = relatedExchange.item1Id === id ? relatedExchange.item2Id : relatedExchange.item1Id;
    const otherItem = items.find(i => i.id === otherItemId);

    const isOwner = item.ownerId === userId;
    const isOtherOwner = otherItem && otherItem.ownerId === userId;

    if (isOwner || isOtherOwner) {
      return res.json({
        ...item,
        revealInfo: true,
        exchange: {
          id: relatedExchange.id,
          otherItem: otherItem,
          contact: isOwner ? relatedExchange.item2Contact : relatedExchange.item1Contact,
          status: relatedExchange.status
        }
      });
    }
  }

  const isOwner = item.ownerId === userId;

  if (isOwner) {
    const pendingExchange = exchanges.find(e =>
      (e.item1Id === id || e.item2Id === id) && e.status === 'pending'
    );
    if (pendingExchange) {
      const otherItemId = pendingExchange.item1Id === id ? pendingExchange.item2Id : pendingExchange.item1Id;
      const otherItem = items.find(i => i.id === otherItemId);
      return res.json({
        ...item,
        revealInfo: true,
        exchange: {
          id: pendingExchange.id,
          otherItem: otherItem,
          status: pendingExchange.status
        }
      });
    }
    return res.json({ ...item, revealInfo: true });
  }

  res.json({
    id: item.id,
    category: item.category,
    mysteryTags: item.mysteryTags,
    image: item.image,
    createdAt: item.createdAt,
    status: item.status,
    revealInfo: false
  });
});

app.post('/api/items', upload.single('image'), (req, res) => {
  const { category, mysteryTags, realName, description, contact, ownerId, ownerName } = req.body;

  if (!category || !mysteryTags || !realName || !contact || !ownerId) {
    return res.status(400).json({ error: '缺少必要字段' });
  }

  if (!req.file) {
    return res.status(400).json({ error: '请上传物品图片' });
  }

  const items = readItems();
  const newItem = {
    id: uuidv4(),
    category,
    mysteryTags: JSON.parse(mysteryTags),
    realName,
    description: description || '',
    contact,
    image: `/uploads/${req.file.filename}`,
    ownerId,
    ownerName: ownerName || '匿名用户',
    status: 'available',
    createdAt: new Date().toISOString()
  };

  items.push(newItem);
  writeItems(items);

  res.status(201).json(newItem);
});

app.post('/api/exchanges', (req, res) => {
  const { myItemId, targetItemId } = req.body;

  if (!myItemId || !targetItemId) {
    return res.status(400).json({ error: '缺少物品ID' });
  }

  if (myItemId === targetItemId) {
    return res.status(400).json({ error: '不能与自己交换' });
  }

  const items = readItems();
  const myItem = items.find(i => i.id === myItemId);
  const targetItem = items.find(i => i.id === targetItemId);

  if (!myItem || !targetItem) {
    return res.status(404).json({ error: '物品不存在' });
  }

  if (myItem.status !== 'available' || targetItem.status !== 'available') {
    return res.status(400).json({ error: '物品状态不允许交换' });
  }

  const exchanges = readExchanges();
  const existingExchange = exchanges.find(e =>
    (e.item1Id === myItemId || e.item2Id === myItemId ||
     e.item1Id === targetItemId || e.item2Id === targetItemId) &&
    (e.status === 'pending' || e.status === 'completed')
  );

  if (existingExchange) {
    return res.status(400).json({ error: '该物品已在交换流程中' });
  }

  const newExchange = {
    id: uuidv4(),
    item1Id: myItemId,
    item2Id: targetItemId,
    item1Contact: myItem.contact,
    item2Contact: targetItem.contact,
    item1Owner: myItem.ownerId,
    item2Owner: targetItem.ownerId,
    status: 'completed',
    createdAt: new Date().toISOString()
  };

  exchanges.push(newExchange);
  writeExchanges(exchanges);

  const updateIndex1 = items.findIndex(i => i.id === myItemId);
  const updateIndex2 = items.findIndex(i => i.id === targetItemId);
  if (updateIndex1 !== -1) items[updateIndex1].status = 'exchanged';
  if (updateIndex2 !== -1) items[updateIndex2].status = 'exchanged';
  writeItems(items);

  res.status(201).json({
    exchange: newExchange,
    targetItem: {
      ...targetItem,
      revealInfo: true
    }
  });
});

app.get('/api/exchanges/my', (req, res) => {
  const { userId } = req.query;
  if (!userId) {
    return res.status(400).json({ error: '缺少用户ID' });
  }

  const exchanges = readExchanges();
  const items = readItems();

  const myExchanges = exchanges
    .filter(e => e.item1Owner === userId || e.item2Owner === userId)
    .map(e => {
      const item1 = items.find(i => i.id === e.item1Id);
      const item2 = items.find(i => i.id === e.item2Id);
      const isItem1Owner = e.item1Owner === userId;
      return {
        ...e,
        myItem: isItem1Owner ? item1 : item2,
        otherItem: isItem1Owner ? item2 : item1,
        otherContact: isItem1Owner ? e.item2Contact : e.item1Contact
      };
    });

  res.json(myExchanges);
});

app.delete('/api/items/:id', (req, res) => {
  const { id } = req.params;
  const { userId } = req.query;

  const items = readItems();
  const itemIndex = items.findIndex(i => i.id === id);

  if (itemIndex === -1) {
    return res.status(404).json({ error: '物品不存在' });
  }

  const item = items[itemIndex];

  if (item.ownerId !== userId) {
    return res.status(403).json({ error: '无权限删除' });
  }

  if (item.status !== 'available') {
    return res.status(400).json({ error: '物品正在交换中，无法删除' });
  }

  items.splice(itemIndex, 1);
  writeItems(items);

  res.json({ message: '删除成功' });
});

app.listen(PORT, () => {
  console.log(`盲盒交换平台后端服务已启动: http://localhost:${PORT}`);
});
