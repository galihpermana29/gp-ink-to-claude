import './app.css';

const plans = [
  { name: 'Starter', price: '$0' },
  { name: 'Pro', price: '$12' },
  { name: 'Team', price: '$49' },
];

export default function App() {
  return (
    <>
      <nav className="nav">
        <div className="logo">acme</div>
        <div className="links">
          <a href="#">Product</a>
          <a href="#">Pricing</a>
          <a href="#">Docs</a>
          <a href="#">Blog</a>
        </div>
        <button className="burger">☰</button>
      </nav>
      <main>
        <h1>Pricing</h1>
        <p>Simple plans for everyone.</p>
        <section className="cards">
          {plans.map((p) => (
            <div className="card" key={p.name}>
              <h2>{p.name}</h2>
              <div className="price">{p.price}<small>/mo</small></div>
              <button>Choose {p.name}</button>
            </div>
          ))}
        </section>
      </main>
    </>
  );
}
