const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');
const odbc = require('odbc');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use('/images', express.static('images'));

let connection = null;
let users = [];
let favorites = {};
let orders = [];

const usersFile = path.join(__dirname, 'users.json');
const favoritesFile = path.join(__dirname, 'favorites.json');
const ordersFile = path.join(__dirname, 'orders.json');

const ADMIN_USER = { login: "admin", password: "5530", isAdmin: true };

// Функции для работы с файлами
function readJSON(filePath, defaultValue) {
    try {
        if (fs.existsSync(filePath)) {
            const data = fs.readFileSync(filePath, 'utf8');
            if (data && data.trim()) {
                return JSON.parse(data);
            }
        }
        return defaultValue;
    } catch (error) {
        console.error(`Ошибка чтения ${filePath}:`, error.message);
        return defaultValue;
    }
}

function writeJSON(filePath, data) {
    try {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
        return true;
    } catch (error) {
        console.error(`Ошибка записи ${filePath}:`, error.message);
        return false;
    }
}

// Загрузка данных
function loadUsers() {
    users = readJSON(usersFile, [
        { UserID: 1, Login: "user", Password: "123456", FullName: "Иван Петров" }
    ]);
    console.log(`Загружено ${users.length} пользователей`);
}

function loadFavorites() {
    favorites = readJSON(favoritesFile, {});
    let total = 0;
    for (let id in favorites) total += favorites[id].length;
    console.log(`Загружено избранное: ${total} товаров`);
}

function loadOrders() {
    orders = readJSON(ordersFile, []);
    console.log(`Загружено ${orders.length} заказов`);
}

function saveOrders() {
    writeJSON(ordersFile, orders);
}

// Подключение к Access
async function connectToDatabase() {
    try {
        const dbPath = path.join(__dirname, 'database', 'store.accdb');
        if (!fs.existsSync(dbPath)) {
            console.error('Файл базы данных не найден!');
            process.exit(1);
        }
        const connStr = `DRIVER={Microsoft Access Driver (*.mdb, *.accdb)};DBQ=${dbPath};`;
        connection = await odbc.connect(connStr);
        const count = await connection.query('SELECT COUNT(*) as c FROM Products');
        console.log(`Подключено к Access. Товаров: ${count[0].c}`);
        return true;
    } catch (error) {
        console.error('Ошибка подключения:', error.message);
        process.exit(1);
    }
}


// Регистрация
app.post('/api/register', (req, res) => {
    const { login, password, fullname } = req.body;
    if (!login || !password) return res.status(400).json({ error: 'Заполните поля' });
    if (users.find(u => u.Login === login)) {
        return res.status(400).json({ error: 'Логин занят' });
    }
    const newUser = {
        UserID: users.length + 1,
        Login: login,
        Password: password,
        FullName: fullname || login
    };
    users.push(newUser);
    writeJSON(usersFile, users);
    favorites[newUser.UserID] = [];
    writeJSON(favoritesFile, favorites);
    res.json({ success: true });
});

// Вход
app.post('/api/login', (req, res) => {
    const { login, password } = req.body;
    
    if (login === ADMIN_USER.login && password === ADMIN_USER.password) {
        return res.json({
            success: true,
            user: { id: 0, login: ADMIN_USER.login, fullname: "Администратор", isAdmin: true }
        });
    }
    
    const user = users.find(u => u.Login === login && u.Password === password);
    if (user) {
        res.json({
            success: true,
            user: { id: user.UserID, login: user.Login, fullname: user.FullName, isAdmin: false }
        });
    } else {
        res.status(401).json({ error: 'Неверный логин или пароль' });
    }
});

// Профиль
app.get('/api/profile/:userId', (req, res) => {
    const userId = parseInt(req.params.userId);
    if (userId === 0) {
        return res.json({ id: 0, login: ADMIN_USER.login, fullname: "Администратор" });
    }
    const user = users.find(u => u.UserID === userId);
    if (user) {
        res.json({ id: user.UserID, login: user.Login, fullname: user.FullName });
    } else {
        res.status(404).json({ error: 'Не найден' });
    }
});

app.put('/api/profile/:userId', (req, res) => {
    const userId = parseInt(req.params.userId);
    if (userId === 0) return res.json({ success: true });
    const user = users.find(u => u.UserID === userId);
    if (user) {
        user.FullName = req.body.fullname || user.FullName;
        writeJSON(usersFile, users);
        res.json({ success: true });
    } else {
        res.status(404).json({ error: 'Не найден' });
    }
});

// Избранное
app.post('/api/favorites/:userId/:productId', (req, res) => {
    const userId = parseInt(req.params.userId);
    const productId = parseInt(req.params.productId);
    if (userId === 0) return res.json({ success: true });
    if (!favorites[userId]) favorites[userId] = [];
    if (!favorites[userId].includes(productId)) {
        favorites[userId].push(productId);
        writeJSON(favoritesFile, favorites);
    }
    res.json({ success: true });
});

app.delete('/api/favorites/:userId/:productId', (req, res) => {
    const userId = parseInt(req.params.userId);
    const productId = parseInt(req.params.productId);
    if (userId === 0) return res.json({ success: true });
    if (favorites[userId]) {
        favorites[userId] = favorites[userId].filter(id => id !== productId);
        writeJSON(favoritesFile, favorites);
    }
    res.json({ success: true });
});

app.get('/api/favorites/:userId', async (req, res) => {
    const userId = parseInt(req.params.userId);
    if (userId === 0) return res.json([]);
    const ids = favorites[userId] || [];
    if (ids.length === 0) return res.json([]);
    const products = await connection.query(`SELECT * FROM Products WHERE ProductID IN (${ids.join(',')})`);
    res.json(products);
});

// Заказы
app.post('/api/orders', (req, res) => {
    const { userId, customer, items, total } = req.body;
    const newOrder = {
        orderId: orders.length + 1,
        userId: userId,
        customer: customer,
        items: items,
        total: total,
        date: new Date().toISOString(),
        status: 'новый'
    };
    orders.push(newOrder);
    saveOrders();
    console.log(`Создан заказ #${newOrder.orderId} для пользователя ${userId}`);
    res.json({ success: true, orderId: newOrder.orderId });
});

// Получение заказов (админ видит все, пользователь - свои)
app.get('/api/orders/:userId', async (req, res) => {
    const userId = parseInt(req.params.userId);
    let userOrders = [];
    
    if (userId === 0) {
        // Админ - все заказы
        userOrders = [...orders];
        console.log(` Админ: показано ${userOrders.length} заказов`);
    } else {
        // Обычный пользователь - только свои
        userOrders = orders.filter(o => o.userId === userId);
        console.log(`👤 Пользователь ${userId}: показано ${userOrders.length} заказов`);
    }
    
    if (userOrders.length === 0) {
        return res.json([]);
    }
    
    // Получаем все ID товаров
    const allProductIds = [];
    userOrders.forEach(order => {
        order.items.forEach(item => {
            if (!allProductIds.includes(item.id)) allProductIds.push(item.id);
        });
    });
    
    let productsMap = {};
    if (allProductIds.length > 0) {
        try {
            const products = await connection.query(`SELECT * FROM Products WHERE ProductID IN (${allProductIds.join(',')})`);
            products.forEach(p => { productsMap[p.ProductID] = p; });
        } catch (err) {
            console.error('Ошибка загрузки товаров:', err);
        }
    }
    
    const enrichedOrders = userOrders.map(order => {
        const enrichedItems = order.items.map(item => {
            const info = productsMap[item.id];
            return {
                ...item,
                name: info ? info.Name1 : item.name,
                price: info ? info.Price : item.price,
                image: info ? info.ImagePath : item.image
            };
        });
        
        let customerInfo = order.customer;
        if (userId === 0) {
            const userInfo = users.find(u => u.UserID === order.userId);
            customerInfo = {
                ...order.customer,
                login: userInfo ? userInfo.Login : 'unknown',
                userFullname: userInfo ? userInfo.FullName : order.customer.fullname
            };
        }
        
        return { ...order, items: enrichedItems, customer: customerInfo };
    }).reverse();
    
    res.json(enrichedOrders);
});

// Обновление статуса заказа (только админ)
app.put('/api/admin/orders/:orderId', (req, res) => {
    const orderId = parseInt(req.params.orderId);
    const { status } = req.body;
    
    const orderIndex = orders.findIndex(o => o.orderId === orderId);
    if (orderIndex === -1) {
        return res.status(404).json({ error: 'Заказ не найден' });
    }
    
    const validStatuses = ['новый', 'обработан', 'доставлен', 'отменен'];
    if (!validStatuses.includes(status)) {
        return res.status(400).json({ error: 'Неверный статус' });
    }
    
    orders[orderIndex].status = status;
    saveOrders();
    console.log(`Админ изменил статус заказа #${orderId} на "${status}"`);
    res.json({ success: true });
});

// Получение всех пользователей (для админа)
app.get('/api/admin/users', (req, res) => {
    const usersList = users.map(u => ({
        id: u.UserID,
        login: u.Login,
        fullname: u.FullName
    }));
    res.json(usersList);
});

// Товары
app.get('/api/products', async (req, res) => {
    const products = await connection.query('SELECT * FROM Products ORDER BY ProductID');
    res.json(products);
});

app.get('/api/products/:id', async (req, res) => {
    const product = await connection.query(`SELECT * FROM Products WHERE ProductID = ${req.params.id}`);
    if (product.length) res.json(product[0]);
    else res.status(404).json({ error: 'Не найден' });
});

app.delete('/api/admin/products/:productId', async (req, res) => {
    const productId = parseInt(req.params.productId);
    await connection.query(`DELETE FROM Products WHERE ProductID = ${productId}`);
    for (let uid in favorites) {
        favorites[uid] = favorites[uid].filter(id => id !== productId);
    }
    writeJSON(favoritesFile, favorites);
    res.json({ success: true });
});

app.get('/api/status', async (req, res) => {
    const count = await connection.query('SELECT COUNT(*) as c FROM Products');
    res.json({
        status: 'ok',
        products: count[0].c,
        orders: orders.length,
        users: users.length
    });
});

// Запуск
async function start() {

    loadUsers();
    loadFavorites();
    loadOrders();
    await connectToDatabase();
    
    app.listen(PORT, () => {
        console.log(`СЕРВЕР: http://localhost:${PORT}`);
        console.log(`Админ: admin / 5530`);
        console.log(`Всего заказов в базе: ${orders.length}`);
    });
}

start();