// Scaled CTC forward/backward. Return d(-log P(text))/d(logits).
#include <vector>
#include <cmath>
#include <algorithm>
#include <cstddef>

// On a long continuous keyboard lesson the total mass for completed
// paths can underflow even after per-frame scaling. In that case redo the
// same recurrence in log space, without dropping or shortening the lesson.
static double logsum(double x, double y) {
    if (x == -INFINITY || y == -INFINITY) return std::max(x, y);
    return std::max(x, y) + std::log1p(std::exp(-std::abs(x - y)));
}

static double log_ctc(int T, int C, const float* p, float* grad,
                      const std::vector<int>& col, const std::vector<int>& skip) {
    const int S = int(col.size());
    std::vector<double> a(std::size_t(T + 1) * S, -INFINITY), b(S, -INFINITY), next(S);
    std::vector<double> lp(T * C);
    for (int j = 0; j < T * C; ++j) lp[j] = std::log(double(p[j]));
    a[0] = 0;
    for (int t = 0; t < T; ++t) {
        auto r = a.data() + std::size_t(t) * S;
        for (int i = 0; i < S; ++i) {
            double v = i ? logsum(r[i], r[i-1]) : r[i];
            if (skip[i]) v = logsum(v, r[i-2]);
            r[S+i] = v + lp[t*C+col[i]];
        }
    }
    const double z = logsum(a.back(), a[a.size()-2]);
    if (!std::isfinite(z)) return INFINITY;
    b[S-1] = b[S-2] = 0;
    std::copy(p, p + T*C, grad);
    for (int t = T-1; t >= 0; --t) {
        auto r = a.data() + std::size_t(t+1) * S;
        for (int i = 0; i < S; ++i) {
            int j = t*C + col[i];
            grad[j] -= float(std::exp(r[i] + b[i] - z));
            next[i] = b[i] + lp[j];
        }
        for (int i = 0; i < S; ++i) {
            b[i] = i+1 < S ? logsum(next[i], next[i+1]) : next[i];
            if (i+2 < S && skip[i+2]) b[i] = logsum(b[i], next[i+2]);
        }
    }
    return -z;
}

extern "C" double ctc(int T, int C, int L, const int* y, const float* p, float* grad) {
    // Interleave blank states with the target letters. A transition may
    // skip a blank only between two different letters.
    const int S = 2*L + 1;
    std::vector<int> col(S), skip(S);
    for (int i = 1; i < S; i += 2) {
        col[i] = y[i/2];
        skip[i] = i > 1 && col[i] != col[i-2];
    }
    std::vector<double> a(std::size_t(T+1) * S), b(S), next(S), scales(T);
    a[0] = 1;
    double loss = 0;
    for (int t = 0; t < T; ++t) {
        auto r = a.data() + std::size_t(t) * S;
        double z = 0;
        for (int i = 0; i < S; ++i) {
            double v = r[i] + (i ? r[i-1] : 0) + (skip[i] ? r[i-2] : 0);
            r[S+i] = v * p[t*C+col[i]];
            z += r[S+i];
        }
        if (!(z > 1e-280)) return log_ctc(T, C, p, grad, col, skip);
        scales[t] = 1/z;
        loss -= std::log(z);
        for (int i = 0; i < S; ++i) r[S+i] *= scales[t];
    }
    double z = a.back() + a[a.size()-2];
    if (!(z > 1e-280)) return log_ctc(T, C, p, grad, col, skip);
    loss -= std::log(z);
    b[S-1] = b[S-2] = 1/z;
    std::copy(p, p + T*C, grad);
    for (int t = T-1; t >= 0; --t) {
        auto r = a.data() + std::size_t(t+1) * S;
        for (int i = 0; i < S; ++i) {
            grad[t*C+col[i]] -= float(r[i] * b[i]);
            next[i] = b[i] * p[t*C+col[i]] * scales[t];
        }
        for (int i = 0; i < S; ++i)
            b[i] = next[i] + (i+1 < S ? next[i+1] : 0)
                   + (i+2 < S && skip[i+2] ? next[i+2] : 0);
    }
    for (int j = 0; j < T*C; ++j)
        if (!std::isfinite(grad[j])) return log_ctc(T, C, p, grad, col, skip);
    return loss;
}
