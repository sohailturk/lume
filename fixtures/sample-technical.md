# Lume Technical Sample

This fixture exercises the Markdown pipeline: headings, fenced code blocks, and a local image.

## Python Example

```python
def greet(name: str) -> str:
    return f"Hello, {name}!"

print(greet("Lume"))
```

A deliberately long line follows so horizontal scrolling can be verified:

```python
LONG_LINE = compute_metrics(alpha=1, beta=2, gamma=3, delta=4, epsilon=5, zeta=6, eta=7, theta=8, iota=9, kappa=10, lambda_=11, mu=12, nu=13, xi=14, omicron=15, pi=16, rho=17, sigma=18, tau=19)  # LUME_MD_LONG_LINE_MARKER
```

## Rust Example

```rust
fn main() {
    let title = "Lume";
    println!("Hello, {title}!");
}
```

### Unknown Language

```unknownlang
mystery -> (x) => x * 42
```

## Local Image

The image below is loaded from the fixtures directory:

![Lume sample diagram](./images/sample-diagram.png)

### More Details

- Headings cover H1 through H3.
- Code fences cover Python, Rust, and an unknown language tag.
- The image lives at `fixtures/images/sample-diagram.png`.
