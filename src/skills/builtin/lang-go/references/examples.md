# Go edge cases: before and after

## Goroutine leak on early return

```go
// Before: on ctx.Done() Run returns, and every goroutine still running blocks on `done <-` forever.
done := make(chan Result)
for _, j := range jobs {
	go func(j Job) { done <- Result{ID: j.ID, Err: j.Do(ctx)} }(j)
}
for range jobs {
	select {
	case r := <-done:
		handle(r)
	case <-ctx.Done():
		return ctx.Err()
	}
}

// After: a buffer as large as the number of senders means no send ever blocks.
done := make(chan Result, len(jobs))
```

`errgroup.WithContext` plus `g.SetLimit(n)` is usually the better tool: it cancels siblings on the first error and caps concurrency.

## Typed nil in an error interface

```go
// Before: returns a non-nil error interface holding a nil *ValidationError.
func validate(u User) error {
	var verr *ValidationError
	if u.Email == "" {
		verr = &ValidationError{Field: "email"}
	}
	return verr // caller sees err != nil even for a valid user
}

// After
func validate(u User) error {
	if u.Email == "" {
		return &ValidationError{Field: "email"}
	}
	return nil
}
```

## `append` aliasing

```go
base := make([]string, 0, 8)
base = append(base, "a", "b")
x := append(base, "x") // writes base's backing array at index 2
y := append(base, "y") // overwrites the same slot: x[2] is now "y"

// After: give each result its own array.
x := append(slices.Clone(base), "x")
y := append(slices.Clone(base), "y")
```

## `defer` in a loop

```go
// Before: every file stays open until processAll returns; thousands of files hit the fd limit.
for _, p := range paths {
	f, err := os.Open(p)
	if err != nil {
		return err
	}
	defer f.Close()
	if err := process(f); err != nil {
		return err
	}
}

// After: one function call per file, so each defer runs per iteration.
for _, p := range paths {
	if err := processFile(p); err != nil {
		return err
	}
}
```

## Using a response before its error

```go
// Before: when Get fails, resp is nil and the deferred Close panics.
resp, err := client.Get(url)
defer resp.Body.Close()
if err != nil {
	return err
}

// After
resp, err := client.Get(url)
if err != nil {
	return err
}
defer resp.Body.Close()
```

## Closing a written file

```go
// Before: a failed flush on Close is silently lost; the caller thinks the file is complete.
f, err := os.Create(path)
if err != nil {
	return err
}
defer f.Close()
_, err = f.Write(data)
return err

// After
f, err := os.Create(path)
if err != nil {
	return err
}
if _, err := f.Write(data); err != nil {
	f.Close()
	return err
}
return f.Close()
```
