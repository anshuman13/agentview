// The last value computed for a key. Hub pages draw many frames between two changes of their rows, so what they derive
// from all rows is kept until the hub copy, the minute or the page's own choices change.
use std::cell::RefCell;
use std::rc::Rc;

pub struct Memo<K, V>(RefCell<Option<(K, Rc<V>)>>);

impl<K, V> Default for Memo<K, V> {
    fn default() -> Self {
        Self(RefCell::new(None))
    }
}

impl<K: PartialEq, V> Memo<K, V> {
    pub fn get(&self, key: K, make: impl FnOnce() -> V) -> Rc<V> {
        if let Some((k, v)) = &*self.0.borrow()
            && *k == key
        {
            return v.clone();
        }
        let v = Rc::new(make());
        *self.0.borrow_mut() = Some((key, v.clone()));
        v
    }
}

#[cfg(test)]
mod tests {
    use super::Memo;

    #[test]
    fn computes_again_only_for_another_key() {
        let memo = Memo::default();
        assert_eq!(*memo.get((1, "a"), || 10), 10);
        assert_eq!(*memo.get((1, "a"), || 20), 10);
        assert_eq!(*memo.get((2, "a"), || 30), 30);
        assert_eq!(*memo.get((1, "a"), || 40), 40);
    }
}
