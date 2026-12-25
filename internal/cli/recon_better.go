package cli

import (
	"fmt"
	"sync"
	"time"

	"github.com/ehrlich-b/cube/internal/recon"
	"github.com/spf13/cobra"
)

// betterRun is what --better, --summary and --better-limit ask for.
type betterRun struct {
	on, summary bool
	roux        bool
	limit       time.Duration
}

func addBetterFlags(cmd *cobra.Command) {
	cmd.Flags().Bool("better", false, "For each step, show the site's algorithm for the case and any shorter way to do it")
	cmd.Flags().Bool("summary", false, "With --file and --better, print only what the suggestions add up to")
	cmd.Flags().Duration("better-limit", recon.SearchLimit, "The longest one --better search may run")
}

func betterFlags(cmd *cobra.Command) (betterRun, error) {
	var b betterRun
	b.on, _ = cmd.Flags().GetBool("better")
	b.summary, _ = cmd.Flags().GetBool("summary")
	b.limit, _ = cmd.Flags().GetDuration("better-limit")
	switch {
	case b.summary && !(b.on && cmd.Flags().Changed("file")):
		return b, fmt.Errorf("--summary adds up a file of solves: give --file and --better with it")
	case cmd.Flags().Changed("better-limit") && !b.on:
		return b, fmt.Errorf("--better-limit needs --better")
	case b.limit <= 0:
		return b, fmt.Errorf("--better-limit must be more than zero")
	}
	return b, nil
}

// said is the line under any suggestions.
func (b betterRun) said() string {
	long := "the last six edges of Roux"
	if b.roux {
		long = "second blocks and the last six edges of Roux"
	}
	return fmt.Sprintf("Fewer turns is not always faster in the hand, and a different ending changes what comes next, so what the steps save does not add up to a shorter solve. A search stops after %s or %d turns (%d for %s).", b.limit, recon.SearchDepth, recon.EndDepth, long)
}

// readWorkers is how many solves of a file are read at once.
const readWorkers = 4

// readEntries reads each solve of a list, betters it if asked, and hands the
// results to each in the list's order. No more than a few readings are held.
func readEntries(hold string, entries []recon.Entry, better betterRun, each func(recon.Entry, *recon.Reading, error) error) error {
	type result struct {
		reading *recon.Reading
		err     error
	}
	read := func(e recon.Entry) result {
		reading, err := recon.ReadEntry(hold, e)
		if err == nil && reading != nil && better.on {
			err = reading.Improve(better.limit)
		}
		return result{reading, err}
	}
	if !better.on {
		for _, e := range entries {
			r := read(e)
			if err := each(e, r.reading, r.err); err != nil {
				return err
			}
		}
		return nil
	}
	// One channel per solve, queued in order; the queue's size bounds the work.
	queue := make(chan chan result, 4*readWorkers)
	stop := make(chan struct{})
	var workers sync.WaitGroup
	turns := make(chan struct{}, readWorkers)
	workers.Add(1)
	go func() {
		defer workers.Done()
		defer close(queue)
		for _, e := range entries {
			out := make(chan result, 1)
			select {
			case queue <- out:
			case <-stop:
				return
			}
			turns <- struct{}{}
			go func() {
				out <- read(e)
				<-turns
			}()
		}
	}()
	defer workers.Wait()
	defer close(stop)
	i := 0
	for out := range queue {
		r := <-out
		if err := each(entries[i], r.reading, r.err); err != nil {
			return err
		}
		i++
	}
	return nil
}
